// Example: an Aisle Platform API serving multiple retailer tenants.
// Each retailer's SPA hits this same API; validator picks the right tenant.

import express from 'express';
import { createValidator } from '@clawciam/server';
import { mountExpress } from '@clawciam/server/express';

const validator = createValidator({
  acceptedTenants: [
    { tenantId: '11111111-1111-1111-1111-111111111111', audience: 'spa-lulu', retailerId: 'lulu' },
    { tenantId: '22222222-2222-2222-2222-222222222222', audience: 'spa-iris', retailerId: 'iris' },
  ],
  // hot-reload from your DB every 5 min
  reloadTenants: async () => loadAcceptedTenantsFromDB(),
  reloadTenantsMs: 5 * 60_000,
});

const app = express();
app.use(mountExpress(validator));

app.get('/api/me', (req, res) => {
  res.json({ user: req.user });
});

app.get('/api/dresses', (req, res) => {
  // Use req.user.retailerId as the Cosmos partition key
  res.json({ retailer: req.user.retailerId, dresses: [] });
});

app.listen(3000, () => console.log('listening on :3000'));

async function loadAcceptedTenantsFromDB() {
  // your code here
  return [];
}
