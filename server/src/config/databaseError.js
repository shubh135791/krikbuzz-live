// Log only driver error identifiers. MongoDB error messages may include the URI.
function identifier(value) {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value)) return value
  return undefined
}

function errorIdentifiers(error) {
  return {
    name: identifier(error?.name),
    code: identifier(error?.code ?? error?.cause?.code),
    codeName: identifier(error?.codeName),
  }
}

export function databaseErrorDetails(error) {
  const details = errorIdentifiers(error)
  // Atlas can use a generic error code even when its message identifies bad credentials.
  if (details.code === 18 || details.codeName === 'AuthenticationFailed' ||
      (details.name === 'MongoServerError' && /^(?:bad auth\s*:|authentication failed\b)/i.test(error.message))) {
    details.category = 'authentication'
  }

  const servers = error?.reason?.servers
  if (servers instanceof Map) {
    details.topology = identifier(error.reason.type)
    details.serverErrors = [...servers.values()]
      .filter((server) => server.error)
      .slice(0, 3)
      .map((server) => errorIdentifiers(server.error))
  }
  return details
}
