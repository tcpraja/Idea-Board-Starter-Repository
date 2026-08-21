const API_URL = window.location.port === '8001' ? 'http://localhost:3000/api/ideas' : '/api/ideas';
const statuses = ['backlog', 'progress', 'done'];
const statusLabels = { backlog: 'Backlog', progress: 'In progress', done: 'Done' };
let ideas = [];

const dialog = document.querySelector('#idea-dialog');
const form = document.querySelector('#idea-form');
const titleInput = document.querySelector('#idea-title');
const descriptionInput = document.querySelector('#idea-description');
const statusInput = document.querySelector('#idea-status');
const idInput = document.querySelector('#idea-id');

async function requestApi(url, options = {}) {
  const response = await fetch(url, options);
  const data = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(data?.error || 'The server request failed.');
  return data;
}

async function loadIdeas() {
  ideas = await requestApi(API_URL);
  render();
}

function showRequestError(error) {
  console.error(error);
  alert(error.message);
}

function render() {
  document.querySelector('#idea-count').textContent = ideas.length;
  statuses.forEach(status => {
    const list = document.querySelector(`#${status}-list`);
    const matchingIdeas = ideas.filter(idea => idea.status === status);
    list.innerHTML = matchingIdeas.length ? matchingIdeas.map(idea => `
      <article class="idea-card" data-id="${idea.id}">
        <h3>${escapeHtml(idea.title)}</h3>
        <p>${escapeHtml(idea.description)}</p>
        <div class="card-actions">
          <select class="status-select" aria-label="Change status for ${escapeHtml(idea.title)}" data-id="${idea.id}">
            ${statuses.map(option => `<option value="${option}" ${option === idea.status ? 'selected' : ''}>${statusLabels[option]}</option>`).join('')}
          </select>
          <button class="delete-button" type="button" data-id="${idea.id}">Delete</button>
        </div>
      </article>`).join('') : '<p class="empty">Nothing here yet.</p>';
    list.closest('.column').querySelector('.column-count').textContent = matchingIdeas.length;
  });
}

function escapeHtml(value) { return value.replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]); }

function openDialog(idea = null) {
  form.reset();
  idInput.value = idea?.id || '';
  document.querySelector('#dialog-title').textContent = idea ? 'Edit idea' : 'New idea';
  if (idea) { titleInput.value = idea.title; descriptionInput.value = idea.description; statusInput.value = idea.status; }
  dialog.showModal();
  titleInput.focus();
}

function closeDialog() { dialog.close(); }

document.querySelector('#new-idea-button').addEventListener('click', () => openDialog());
document.querySelector('#close-dialog').addEventListener('click', closeDialog);
document.querySelector('#cancel-dialog').addEventListener('click', closeDialog);
document.querySelector('#clear-board-button').addEventListener('click', async () => {
  if (!ideas.length || !confirm('Clear every idea from the board?')) return;
  try {
    await Promise.all(ideas.map(idea => requestApi(`${API_URL}/${idea.id}`, { method: 'DELETE' })));
    await loadIdeas();
  } catch (error) { showRequestError(error); }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const idea = { title: titleInput.value.trim(), description: descriptionInput.value.trim(), status: statusInput.value };
  const request = idInput.value
    ? requestApi(`${API_URL}/${idInput.value}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(idea) })
    : requestApi(API_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(idea) });
  try {
    await request;
    await loadIdeas();
    closeDialog();
  } catch (error) { showRequestError(error); }
});

document.querySelector('.board').addEventListener('change', async event => {
  if (!event.target.classList.contains('status-select')) return;
  const idea = ideas.find(item => item.id === event.target.dataset.id);
  if (!idea) return;
  try {
    await requestApi(`${API_URL}/${idea.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...idea, status: event.target.value }) });
    await loadIdeas();
  } catch (error) { showRequestError(error); }
});

document.querySelector('.board').addEventListener('click', async event => {
  const deleteButton = event.target.closest('.delete-button');
  if (deleteButton) {
    try {
      await requestApi(`${API_URL}/${deleteButton.dataset.id}`, { method: 'DELETE' });
      await loadIdeas();
    } catch (error) { showRequestError(error); }
    return;
  }
  if (event.target.closest('.status-select')) return;
  const card = event.target.closest('.idea-card');
  if (card) openDialog(ideas.find(idea => idea.id === card.dataset.id));
});

loadIdeas().catch(showRequestError);
