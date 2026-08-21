const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, test } = require('node:test');

const databaseFile = path.join(os.tmpdir(), `idea-board-${process.pid}.db`);
process.env.DATABASE_FILE = databaseFile;
process.env.JWT_SECRET = 'test-secret';
process.env.REQUIRE_AUTH = 'false';

const { app, database } = require('./server');
const server = app.listen(0);
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;

async function request(route, options) {
  const response = await fetch(`${baseUrl}${route}`, options);
  const body = await response.json();
  return { response, body };
}

after(() => {
  server.close();
  database.close();
  for (const suffix of ['', '-shm', '-wal']) {
    const file = `${databaseFile}${suffix}`;
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});

test('health and seed data are available', async () => {
  const health = await request('/health');
  const ideas = await request('/api/ideas');
  assert.equal(health.response.status, 200);
  assert.equal(health.body.database, 'sqlite');
  assert.equal(ideas.response.status, 200);
  assert.equal(ideas.body.length, 3);
});

test('idea CRUD and validation work', async () => {
  const invalid = await request('/api/ideas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '' }) });
  assert.equal(invalid.response.status, 400);

  const created = await request('/api/ideas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Test idea', description: 'A test description.', status: 'backlog' }) });
  assert.equal(created.response.status, 201);

  const updated = await request(`/api/ideas/${created.body.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Updated idea', description: 'Updated description.', status: 'done' }) });
  assert.equal(updated.response.status, 200);
  assert.equal(updated.body.status, 'done');

  const deleted = await request(`/api/ideas/${created.body.id}`, { method: 'DELETE' });
  assert.equal(deleted.response.status, 200);
  assert.equal(deleted.body.title, 'Updated idea');
});

test('users can register and log in', async () => {
  const email = `test-${Date.now()}@example.com`;
  const registration = await request('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'password-123' }) });
  const login = await request('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'password-123' }) });
  assert.equal(registration.response.status, 201);
  assert.equal(login.response.status, 200);
  assert.ok(login.body.token);
});
