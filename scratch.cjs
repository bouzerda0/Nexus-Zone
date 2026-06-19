const fetch = require('node-fetch');

const query = `
  query GetAllUsers($limit: Int!, $offset: Int!, $search: String) {
    user(
      limit: $limit
      offset: $offset
      order_by: { createdAt: desc }
      where: {
        _or: [
          { login: { _ilike: $search } }
          { email: { _ilike: $search } }
        ]
      }
    ) {
      id
      login
    }
    user_aggregate(
      where: {
        _or: [
          { login: { _ilike: $search } }
          { email: { _ilike: $search } }
        ]
      }
    ) {
      aggregate { count }
    }
  }
`;

fetch('https://learn.zone01oujda.ma/api/graphql-engine/v1/graphql', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    query,
    variables: { limit: 10, offset: 0, search: '%' }
  })
}).then(r => r.json()).then(console.log).catch(console.error);
