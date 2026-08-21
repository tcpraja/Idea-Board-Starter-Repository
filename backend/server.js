require('dotenv').config();

const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const express = require('express');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const jwt = require('jsonwebtoken');
const morgan = require('morgan');

const port = Number(process.env.PORT || 3000);
const jwtSecret = process.env.JWT_SECRET || 'development-only-secret';
const requireAuth = process.env.REQUIRE_AUTH === 'true';
const databaseFile = path.resolve(process.env.DATABASE_FILE || path.join(__dirname, 'data', 'ideas.db'));

fs.mkdirSync(path.dirname(databaseFile), { recursive: true });
const database = new Database(databaseFile);
database.pragma('journal_mode = WAL');
database.exec(`
  CREATE TABLE IF NOT EXISTS ideas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('backlog', 'progress', 'done')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

const seedIdeas = [
  ['Neighborhood reading room', 'Turn an unused corner into a welcoming place to read and share books.', 'backlog'],
  ['Weekly maker meetup', 'A low-pressure evening for showing works in progress and trading feedback.', 'progress'],
  ['Community recipe archive', 'Collect favorite recipes and the stories attached to them.', 'done']
];
if (database.prepare('SELECT COUNT(*) AS count FROM ideas').get().count === 0) {
  const insertSeed = database.prepare('INSERT INTO ideas (title, description, status) VALUES (?, ?, ?)');
  database.transaction(() => seedIdeas.forEach(idea => insertSeed.run(...idea)))();
}

const app = express();
const validStatuses = new Set(['backlog', 'progress', 'done']);
const frontendDirectory = path.resolve(__dirname, '..', 'frontend');

app.use(helmet());
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(express.json({ limit: '20kb' }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false }));
app.use((request, response, next) => {
  response.setHeader('Access-Control-Allow-Origin', process.env.FRONTEND_ORIGIN || 'http://localhost:8001');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  if (request.method === 'OPTIONS') return response.sendStatus(204);
  next();
});

app.get('/', (request, response) => {
  if (fs.existsSync(path.join(frontendDirectory, 'index.html'))) return response.sendFile(path.join(frontendDirectory, 'index.html'));
  response.json({ name: 'Idea Board API', endpoints: ['/api/ideas', '/api/auth/login', '/health'] });
});

app.use(express.static(frontendDirectory));

app.get('/api', (request, response) => {
  response.json({ name: 'Idea Board API', endpoints: ['/api/ideas', '/api/auth/login', '/health'] });
});

app.get('/health', (request, response) => {
  response.json({ status: 'ok', database: 'sqlite' });
});

app.post('/api/auth/register', async (request, response, next) => {
  try {
    const { email, password } = request.body;
    if (!isValidCredentials(email, password)) return response.status(400).json({ error: 'A valid email and password of at least 8 characters are required.' });
    const passwordHash = await bcrypt.hash(password, 12);
    const result = database.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run(email.trim().toLowerCase(), passwordHash);
    response.status(201).json({ token: createToken({ id: result.lastInsertRowid, email: email.trim().toLowerCase() }) });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return response.status(409).json({ error: 'An account with that email already exists.' });
    next(error);
  }
});

app.post('/api/auth/login', async (request, response) => {
  const { email, password } = request.body;
  const user = typeof email === 'string' ? database.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase()) : null;
  if (!user || typeof password !== 'string' || !(await bcrypt.compare(password, user.password_hash))) return response.status(401).json({ error: 'Invalid email or password.' });
  response.json({ token: createToken({ id: user.id, email: user.email }) });
});

app.get('/api/ideas', authenticate, (request, response) => {
  response.json(database.prepare('SELECT id, title, description, status FROM ideas ORDER BY id').all().map(normalizeIdea));
});

app.get('/api/ideas/:id', authenticate, (request, response) => {
  const idea = database.prepare('SELECT id, title, description, status FROM ideas WHERE id = ?').get(request.params.id);
  if (!idea) return response.status(404).json({ error: 'Idea not found.' });
  response.json(normalizeIdea(idea));
});

app.post('/api/ideas', authenticate, (request, response) => {
  const { title, description, status = 'backlog' } = request.body;
  if (!isValidIdea(title, description, status)) return response.status(400).json({ error: 'title, description, and a valid status are required.' });
  const result = database.prepare('INSERT INTO ideas (title, description, status) VALUES (?, ?, ?)').run(title.trim(), description.trim(), status);
  response.status(201).json(normalizeIdea(database.prepare('SELECT id, title, description, status FROM ideas WHERE id = ?').get(result.lastInsertRowid)));
});

app.put('/api/ideas/:id', authenticate, (request, response) => {
  const { title, description, status } = request.body;
  if (!isValidIdea(title, description, status)) return response.status(400).json({ error: 'title, description, and a valid status are required.' });
  const result = database.prepare('UPDATE ideas SET title = ?, description = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(title.trim(), description.trim(), status, request.params.id);
  if (!result.changes) return response.status(404).json({ error: 'Idea not found.' });
  response.json(normalizeIdea(database.prepare('SELECT id, title, description, status FROM ideas WHERE id = ?').get(request.params.id)));
});

app.delete('/api/ideas/:id', authenticate, (request, response) => {
  const idea = database.prepare('SELECT id, title, description, status FROM ideas WHERE id = ?').get(request.params.id);
  if (!idea) return response.status(404).json({ error: 'Idea not found.' });
  database.prepare('DELETE FROM ideas WHERE id = ?').run(request.params.id);
  response.json(normalizeIdea(idea));
});

function authenticate(request, response, next) {
  const authorization = request.get('authorization');
  if (!requireAuth && !authorization) return next();
  if (!authorization?.startsWith('Bearer ')) return response.status(401).json({ error: 'A Bearer token is required.' });
  try {
    request.user = jwt.verify(authorization.slice(7), jwtSecret);
    next();
  } catch { response.status(401).json({ error: 'Invalid or expired token.' }); }
}

function createToken(user) { return jwt.sign(user, jwtSecret, { expiresIn: process.env.JWT_EXPIRES_IN || '1h' }); }
function normalizeIdea(idea) { return { ...idea, id: String(idea.id) }; }
function isValidIdea(title, description, status) { return typeof title === 'string' && title.trim().length > 0 && title.length <= 80 && typeof description === 'string' && description.trim().length > 0 && description.length <= 240 && validStatuses.has(status); }
function isValidCredentials(email, password) { return typeof email === 'string' && email.includes('@') && typeof password === 'string' && password.length >= 8; }

app.use((error, request, response, next) => {
  console.error(error);
  response.status(500).json({ error: 'Internal server error.' });
});

if (require.main === module) {
  app.listen(port, () => console.log(`Server listening at http://localhost:${port}`));
}

module.exports = { app, database };
