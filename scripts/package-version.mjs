import assert from 'node:assert/strict'

// SemVer core numbers cannot have leading zeroes; prerelease numeric identifiers
// follow the same rule. Build metadata may contain numeric leading zeroes.
const semanticVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/

export function isPackageVersion(value) {
  if (typeof value !== 'string') return false
  const match = semanticVersion.exec(value)
  return !!match && match[0] === value && !(match[4]?.split('.').some(identifier => /^\d+$/.test(identifier) && identifier.length > 1 && identifier.startsWith('0')))
}

/** A stable version is valid without implying signing, publication or release approval. */
export function verifyPackageVersion(packagedVersion, expectedVersion) {
  assert(isPackageVersion(expectedVersion), 'The project version must be a valid semantic version')
  assert(isPackageVersion(packagedVersion), 'The package version must be a valid semantic version')
  assert.equal(packagedVersion, expectedVersion, 'The package must match the current project version')
}
