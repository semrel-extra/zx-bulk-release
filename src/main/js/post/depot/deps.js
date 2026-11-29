import {semver} from 'zx-extra'
import {topo as _topo, traverseDeps, traverseQueue} from '@semrel-extra/topo'
import {throwAll} from '../../util.js'

export {traverseQueue, traverseDeps} from '@semrel-extra/topo'

// traverseQueue that settles: after the first error no package starts, the running ones finish,
// and the errors come out together — nothing is cut halfway by the exit that follows.
export const settleQueue = async ({queue, prev, cb}) => {
  const errors = []
  await traverseQueue({queue, prev, cb: async (name) => {
    if (errors.length) return
    try { await cb(name) } catch (e) { errors.push(e) }
  }})
  throwAll(errors, 'packages')
}

export const updateDeps = async (pkg) => {
  const changes = []
  const {packages} = pkg.ctx

  await traverseDeps({pkg, packages, cb: async ({name, version, deps, scope, pkg: dep}) => {
    const prev = pkg.latest.meta?.[scope]?.[name]
    const actual = dep?.version
    const next = resolveNextVersion(version, actual, prev)
    const _version = dep?.preversion || resolvePin(version, actual) // NOTE preversion should always be pinned

    pkg[scope] = {...pkg[scope], [name]: _version}  // Update pkg context
    deps[name] = _version                           // Update manifest

    if (!next) return
    changes.push({
      group: 'Dependencies',
      releaseType: 'patch',
      change: 'perf',
      subj: `perf: ${scope} ${name} updated to ${next}`,
    })
  }})

  return changes
}

// The pin a release carries: the declaration if the dependency's version satisfies it, else that version. The manifest
// is never written back, so an old exact pin there would otherwise go out again on every release that keeps it.
export const resolvePin = (decl, actual) => {
  // https://yarnpkg.com/features/workspaces
  const range = subsWorkspace(decl, actual)
  return actual && !semver.satisfies(actual, range) ? actual : range
}

// The new pin, or null if the last release (prev) went out with it already.
export const resolveNextVersion = (decl, actual, prev) => {
  if (!decl) return null
  const pin = resolvePin(decl, actual)
  return pin === prev ? null : pin
}

export const subsWorkspace = (decl, actual) => {
  if (decl.startsWith('workspace:')) {
    const [, range, caret] = /^workspace:(([\^~*])?.*)$/.exec(decl)

    return caret === range
      ? caret === '*' ? actual : caret + actual
      : range
  }

  return decl
}

export const topo = async ({flags = {}, cwd} = {}) => {
  const ignore = typeof flags.ignore === 'string'
    ? flags.ignore.split(',').map(c => c.trim())
    : Array.isArray(flags.ignore)
      ? flags.ignore
      : []

  const depFilter = flags.onlyWorkspaceDeps ? ({version}) => version.startsWith('workspace:') : undefined
  const pkgFilter = ({manifest: {private: _private, name}}) =>
    !ignore.includes(name) && (flags.includePrivate || !_private)

  return _topo({cwd, pkgFilter, depFilter})
}
