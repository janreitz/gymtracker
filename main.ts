import * as Automerge from '@automerge/automerge';
import { DocHandle, AutomergeUrl, isValidAutomergeUrl, Repo } from '@automerge/automerge-repo';
import { WebSocketClientAdapter } from '@automerge/automerge-repo-network-websocket';
import { IndexedDBStorageAdapter } from '@automerge/automerge-repo-storage-indexeddb';

import Sortable from 'sortablejs';

const CURRENT_SCHEMA_VERSION = 3;

interface ExerciseSet {
  loggedAt?: string;
  loggedBy?: string;
  performedBy?: string;
  weight_kg?: number;
  weightDisplayUnit?: string; // 'kg' or 'lb'
  reps?: number;
  duration_seconds?: number;
  durationDisplayUnit?: string; // 's', 'm', or 'h'
  notes?: string;
}

interface ExerciseDocument {
  name: string;
  notes: string;
  tags: string[];
  createdAt: string;
  createdBy: string;
  lastEditedAt: string;
  lastEditedBy: string;
}

function isExerciseDoc(doc: any): doc is ExerciseDocument {
  return 'notes' in doc;
}

interface Exercise {
  sets: ExerciseSet[];
  docUrl: AutomergeUrl;
  notes: string;
}

interface ParticipantInfo {
  displayName: string;
  joinedAt: string;
  leftAt: string | null; // null = still active
}

interface SessionTemplate {
  name: string;
  exercises: Exercise[];
  createdAt: string;
  createdBy: string;
  lastEditedAt: string;
  lastEditedBy: string;
}

function isSessionTemplate(obj: any): obj is SessionTemplate {
  return !('participants' in obj);
}

interface Session {
  participants: Record<string, ParticipantInfo>; // userId -> info
  exercises: Exercise[];
  startedAt: string;
  createdBy: string; // userid
  completedAt?: string;
  lastEditedAt?: string;
  lastEditedBy?: string;
  template: AutomergeUrl | null;
}

function isSession(item: any): item is Session {
  return 'participants' in item;
}

interface GymLog {
  schemaVersion: number;
  userId: string;
  displayName: string;
  activeSessionUrl: AutomergeUrl | null;
  editingDocUrl: AutomergeUrl | null;
  completedSessions: AutomergeUrl[];
  createdAt: string;
  sessionTemplates: AutomergeUrl[];
  exerciseLibrary: AutomergeUrl[]; // User's exercise collection
}

interface SetLogFormElements {
  weight: HTMLInputElement;
  weightUnit: HTMLSelectElement;
  reps: HTMLInputElement;
  duration: HTMLInputElement;
  durationUnit: HTMLSelectElement;
  notes: HTMLInputElement;
  performedBy?: HTMLSelectElement;
}

// Extend Window interface for global variables
declare global {
  interface Window {
    Automerge: typeof Automerge;
    repo: Repo;
    loadExistingDocument: () => void;
    createNewDocument: () => void;
    clearData: () => void;
    copyMainDocumentUrl: () => void;
    copySerializedMainDocument: () => void;
  }
}

// Make functions globally available for onclick handlers
window.loadExistingDocument = loadExistingDocument;
window.createNewDocument = createNewDocument;
window.clearData = clearData;
window.copyMainDocumentUrl = copyMainDocumentUrl;
window.copySerializedMainDocument = copySerializedMainDocument;

const repo = new Repo({
  network: [new WebSocketClientAdapter('wss://sync.automerge.org')],
  storage: new IndexedDBStorageAdapter(),
});

let mainDocHandle: DocHandle<GymLog> | null = null;

interface ExerciseInfoCache {
  name: string;
  handle: DocHandle<ExerciseDocument> | null;
  referencedBy: AutomergeUrl[];
}

interface RenderContext {
  readonly gymLog: GymLog;
  readonly gymLogHandle: DocHandle<GymLog>;
  readonly exerciseInfoCache: Record<AutomergeUrl, ExerciseInfoCache>;
  readonly sessionCache: Record<AutomergeUrl, DocHandle<Session>>;
  readonly templateCache: Record<AutomergeUrl, DocHandle<SessionTemplate>>;
  readonly activeSession: Session | null;
  readonly activeSessionHandle: DocHandle<Session> | null;
  readonly activeSessionTemplateHandle: DocHandle<SessionTemplate> | null;
  readonly editingDocHandle: DocHandle<Session | SessionTemplate | ExerciseDocument> | null;
}

async function createRenderContext(gymLogHandle: DocHandle<GymLog>): Promise<RenderContext> {
  const gymLog: GymLog = gymLogHandle.doc();
  const activeSessionHandle = await (async () => {
    if (!gymLog.activeSessionUrl) {
      return null;
    }

    let sessionHandle;
    try {
      sessionHandle = await repo.find<Session>(gymLog.activeSessionUrl);
    } catch (error) {
      return null;
    }

    sessionHandle.on('change', (_change: { doc: Session }) => {
      console.log('Session document changed, re-rendering');
      scheduleRender();
    });

    return sessionHandle;
  })();

  const activeSession = activeSessionHandle ? activeSessionHandle.doc() : null;

  // First, load known exercises
  const exerciseInfoCache: Record<AutomergeUrl, ExerciseInfoCache> = {};
  await Promise.all(
    gymLog.exerciseLibrary.map(async (exerciseUrl) => {
      let infoCache: ExerciseInfoCache = {
        name: '[Unavailable Exercise]',
        handle: null,
        referencedBy: [],
      };
      try {
        const handle = await repo.find<ExerciseDocument>(exerciseUrl);
        const exerciseDoc = handle.doc();
        infoCache.name = exerciseDoc.name;
        infoCache.handle = handle;
      } catch (error) {
        console.warn('Failed to load ExerciseDocument:', exerciseUrl, error);
      }
      exerciseInfoCache[exerciseUrl] = infoCache;
    })
  );

  const sessionCache: Record<AutomergeUrl, DocHandle<Session>> = {};
  const templateCache: Record<AutomergeUrl, DocHandle<SessionTemplate>> = {};
  // Handle corrupted documents, where not all referenced ExerciseUrls are in exerciseLibrary
  const missingExerciseUrls = new Set<AutomergeUrl>();

  await Promise.all([
    ...gymLog.completedSessions.map(async (sessionUrl) => {
      try {
        const sessionHandle = await repo.find<Session>(sessionUrl);
        sessionCache[sessionUrl] = sessionHandle;
        sessionHandle
          .doc()
          .exercises.map((exercise) => exercise.docUrl)
          .forEach((url) => {
            if (url in exerciseInfoCache) {
              exerciseInfoCache[url].referencedBy.push(sessionHandle.url);
            } else {
              missingExerciseUrls.add(url);
            }
          });
      } catch (error) {
        console.warn('Failed to load session:', sessionUrl, error);
      }
    }),
    ...gymLog.sessionTemplates.map(async (url) => {
      try {
        const handle = await repo.find<SessionTemplate>(url);
        templateCache[url] = handle;
        handle
          .doc()
          .exercises.map((exercise) => exercise.docUrl)
          .forEach((url) => {
            if (url in exerciseInfoCache) {
              exerciseInfoCache[url].referencedBy.push(handle.url);
            } else {
              missingExerciseUrls.add(url);
            }
          });
      } catch (error) {
        console.warn('Failed to load template:', url, error);
      }
    }),
  ]);

  // Load missing exercises and add them to the library
  if (missingExerciseUrls.size > 0) {
    console.warn(
      `Missing ${missingExerciseUrls.size} exercises, adding to library:`,
      Array.from(missingExerciseUrls)
    );

    await Promise.all(
      Array.from(missingExerciseUrls).map(async (exerciseUrl) => {
        let infoCache: ExerciseInfoCache = {
          name: '[Unavailable Exercise]',
          handle: null,
          referencedBy: [],
        };
        try {
          const handle = await repo.find<ExerciseDocument>(exerciseUrl);
          const exerciseDoc = handle.doc();
          infoCache.name = exerciseDoc.name;
          infoCache.handle = handle;
        } catch (error) {
          console.warn('Failed to load missing ExerciseDocument:', exerciseUrl, error);
        }
        exerciseInfoCache[exerciseUrl] = infoCache;
      })
    );

    // Add missing exercises to the gym log
    gymLogHandle.change((d: GymLog) => {
      missingExerciseUrls.forEach((url) => {
        if (!d.exerciseLibrary.includes(url)) {
          d.exerciseLibrary.push(url);
        }
      });
    });

    // Now populate referencedBy for the newly loaded exercises
    Object.values(sessionCache).forEach((sessionHandle) => {
      sessionHandle.doc().exercises.forEach((exercise) => {
        if (missingExerciseUrls.has(exercise.docUrl) && exercise.docUrl in exerciseInfoCache) {
          exerciseInfoCache[exercise.docUrl].referencedBy.push(sessionHandle.url);
        }
      });
    });

    Object.values(templateCache).forEach((templateHandle) => {
      templateHandle.doc().exercises.forEach((exercise) => {
        if (missingExerciseUrls.has(exercise.docUrl) && exercise.docUrl in exerciseInfoCache) {
          exerciseInfoCache[exercise.docUrl].referencedBy.push(templateHandle.url);
        }
      });
    });
  }

  return {
    gymLog: gymLog,
    gymLogHandle: gymLogHandle,
    exerciseInfoCache: exerciseInfoCache,
    sessionCache: sessionCache,
    templateCache: templateCache,
    activeSession: activeSession,
    activeSessionHandle: activeSessionHandle,
    activeSessionTemplateHandle:
      activeSession && activeSession.template ? templateCache[activeSession.template] : null,
    editingDocHandle: await (async () => {
      if (!gymLog.editingDocUrl) {
        return null;
      } else {
        const editingHandle = await repo.find<Session | SessionTemplate | ExerciseDocument>(
          gymLog.editingDocUrl
        );
        editingHandle.on(
          'change',
          (_change: { doc: Session | SessionTemplate | ExerciseDocument }) => {
            console.log('Editing document changed, re-rendering');
            scheduleRender();
          }
        );
        return editingHandle;
      }
    })(),
  };
}

function recreateExerciseDatalist(ctx: RenderContext): void {
  // Remove existing datalist if it exists
  const existing = document.getElementById('exercise-suggestions');
  if (existing) {
    existing.remove();
  }

  // Create new datalist
  const exerciseDatalist = document.createElement('datalist');
  exerciseDatalist.id = 'exercise-suggestions';

  Object.values(ctx.exerciseInfoCache).forEach((exerciseCache) => {
    const option = document.createElement('option');
    option.value = exerciseCache.name;
    exerciseDatalist.appendChild(option);
  });

  // Append to app-content so it gets cleared on re-render
  document.body.appendChild(exerciseDatalist);
}

// Use Immediately Invoked Function Expression to simulate function local static variables,
// to avoid exposing currentRenderPromise and renderQueued globally
const scheduleRender = (() => {
  // The returned function holding references to these variables keeps them alive
  let currentRenderPromise: Promise<void> | null = null;
  let renderQueued = false;

  return function (schedulingCode: string = '') {
    if (!currentRenderPromise) {
      currentRenderPromise = render().finally(() => {
        currentRenderPromise = null;

        if (renderQueued) {
          renderQueued = false;
          scheduleRender('queued render');
        }
      });
    } else if (!renderQueued) {
      renderQueued = true;
      console.log(`Render queued (${schedulingCode})`);
    } else {
      console.log(`Render already queued (${schedulingCode})`);
    }
  };
})();

const MAIN_DOC_URL_KEY = 'gymtracker-main-doc-url';
let maybeExistingMainDocUrl = localStorage.getItem(MAIN_DOC_URL_KEY);
if (maybeExistingMainDocUrl && isValidAutomergeUrl(maybeExistingMainDocUrl)) {
  loadMainDocument(maybeExistingMainDocUrl);
} else {
  scheduleRender();
}

async function loadMainDocument(docId: AutomergeUrl): Promise<void> {
  console.log('Attempting to load main document with ID:', docId);
  mainDocHandle = await repo.find<GymLog>(docId);

  try {
    await performMigrations(mainDocHandle, repo);
  } catch (error) {
    console.error('Migration failed:', error);
    alert('Failed to update document format. Please contact support.');
    return;
  }

  localStorage.setItem(MAIN_DOC_URL_KEY, mainDocHandle.url);
  mainDocHandle.on('change', (_change: { doc: GymLog }) => {
    console.log('Main document changed, re-rendering');
    scheduleRender();
  });

  scheduleRender();
}

function createMainDocument(username: string) {
  mainDocHandle = repo.create<GymLog>({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    completedSessions: [],
    sessionTemplates: [],
    exerciseLibrary: [],
    userId: crypto.randomUUID(),
    displayName: username,
    createdAt: new Date().toISOString(),
    activeSessionUrl: null,
    editingDocUrl: null,
  });
  localStorage.setItem(MAIN_DOC_URL_KEY, mainDocHandle.url);
  console.log('Created new main document:', mainDocHandle.url);
  mainDocHandle.on('change', (_change: { doc: GymLog }) => {
    console.log('Main document changed, re-rendering');
    scheduleRender();
  });
  scheduleRender();
}

function loadExistingDocument() {
  const mainDocUrlInputElement = document.getElementById(
    'existing-automerge-url-input'
  ) as HTMLInputElement;
  const mainDocUrlInput = mainDocUrlInputElement.value.trim();
  if (!isValidAutomergeUrl(mainDocUrlInput)) {
    alert('Please enter your main document Id with shape: `automerge:<uuid>)');
    return;
  }

  loadMainDocument(mainDocUrlInput);
}

function createNewDocument() {
  const usernameInput = document.getElementById('new-username-input') as HTMLInputElement;

  if (!usernameInput || usernameInput.value.trim().length === 0) {
    alert('Please enter both username and passphrase');
    return;
  }
  createMainDocument(usernameInput.value.trim());
}

function startSession(ctx: RenderContext, templateUrl: AutomergeUrl | null = null) {
  const now = new Date().toISOString();
  const newSessionHandle = repo.create<Session>({
    participants: {
      [ctx.gymLog.userId]: {
        displayName: ctx.gymLog.displayName,
        joinedAt: now,
        leftAt: null,
      },
    },
    exercises: [],
    startedAt: now,
    createdBy: ctx.gymLog.userId,
    template: templateUrl,
  });
  ctx.gymLogHandle.change((d: GymLog) => {
    d.activeSessionUrl = newSessionHandle.url;
  });
}

async function joinSessionFromUrlPrompt(ctx: RenderContext) {
  const url = promptUrlInput('Enter session URL to join:', 'automerge:...');
  if (!url) {
    return;
  }

  const retrievedDocumentHandle = await repo.find<Session>(url);
  const retrievedDocument = retrievedDocumentHandle.doc();

  if (!isSession(retrievedDocument)) {
    alert('Provided URL did not point to a Session');
    return;
  }

  retrievedDocumentHandle.change((d: Session) => {
    d.participants[ctx.gymLog.userId] = {
      displayName: ctx.gymLog.displayName,
      joinedAt: new Date().toISOString(),
      leftAt: null,
    };
  });
  ctx.gymLogHandle.change((d: GymLog) => {
    d.activeSessionUrl = retrievedDocumentHandle.url;
  });
}

function isActive(participant: ParticipantInfo): boolean {
  return participant.leftAt === null;
}

function completeSession(ctx: RenderContext) {
  if (!ctx.activeSessionHandle) {
    console.log("Can't complete session, no active session");
    return;
  }

  const now: string = new Date().toISOString();

  ctx.activeSessionHandle.change((d: Session) => {
    d.participants[ctx.gymLog.userId].leftAt = now;
  });

  ctx.gymLogHandle.change((d: GymLog) => {
    d.completedSessions.push(ctx.activeSessionHandle!.url);
    d.activeSessionUrl = null;
  });

  console.log('Session completed and archived');
}

function convertWeightToKg(value: number, unit: string): number {
  switch (unit) {
    case 'lb':
      return value / 2.20462;
    case 'kg':
    default:
      return value;
  }
}

function convertDurationToSeconds(value: number, unit: string): number {
  switch (unit) {
    case 'h':
      return value * 3600;
    case 'm':
      return value * 60;
    case 's':
    default:
      return value;
  }
}

function convertKgToDisplayUnit(kg: number, unit: string): number {
  switch (unit) {
    case 'lb':
      return kg * 2.20462;
    case 'kg':
    default:
      return kg;
  }
}

function convertSecondsToDisplayUnit(seconds: number, unit: string): number {
  switch (unit) {
    case 'h':
      return seconds / 3600;
    case 'm':
      return seconds / 60;
    case 's':
    default:
      return seconds;
  }
}

async function render(): Promise<void> {
  console.log('Rendering');
  document.getElementById('user-setup')!.style.display = 'none';
  document.getElementById('main-menu-div')!.style.display = 'none';
  document.getElementById('active-session-div')!.style.display = 'none';
  document.getElementById('template-editor')!.style.display = 'none';
  document.getElementById('loading-screen')!.style.display = 'none';
  document.getElementById('app-content')!.style.display = 'none';

  if (!mainDocHandle) {
    document.getElementById('user-setup')!.style.display = 'block';
    return;
  }

  if (!mainDocHandle.isReady()) {
    renderLoadingScreen();
    return;
  }

  document.getElementById('app-content')!.style.display = 'block';

  // Update derived state
  const ctx = await createRenderContext(mainDocHandle);
  recreateExerciseDatalist(ctx);

  document.getElementById('current-user')!.textContent = ctx.gymLog.displayName;

  if (ctx.editingDocHandle) {
    const editingSession = ctx.editingDocHandle.doc();
    renderEditor(ctx, editingSession, ctx.editingDocHandle);
  } else if (ctx.activeSessionHandle) {
    renderActiveSession(ctx);
  } else {
    const mainMenuDiv = document.getElementById('main-menu-div')!;
    mainMenuDiv.style.display = 'block';
    mainMenuDiv.innerHTML = '';
    mainMenuDiv.append(
      renderSessionSetup(ctx),
      renderTemplateContainer(ctx),
      renderExerciseLibrary(ctx)
    );
  }

  showDebugInfo(ctx);
}

function renderSessionSetup(ctx: RenderContext): HTMLDivElement {
  // Create main container
  const container = document.createElement('div');
  container.className = 'container';

  const header = document.createElement('h3');
  header.className = 'container-header';
  header.textContent = 'Sessions';

  const topButtonRow = document.createElement('div');
  topButtonRow.className = 'top-button-row';

  const newButton = document.createElement('button');
  newButton.textContent = 'Start';
  newButton.onclick = () => startSession(ctx);

  const joinButton = document.createElement('button');
  joinButton.textContent = 'Join...';
  joinButton.onclick = () => joinSessionFromUrlPrompt(ctx);

  topButtonRow.append(newButton, joinButton);
  container.append(header, topButtonRow);

  // Create details element for completed sessions
  if (ctx.gymLog.completedSessions.length > 0) {
    const details = document.createElement('details');
    details.className = 'content-details';

    details.ontoggle = () => {
      if (!details.open) {
        return;
      }
      // Protect against multiple append
      if (details.dataset.loaded === 'true') return;

      const completedSessionList = renderCompletedSessionList(ctx);
      details.appendChild(completedSessionList);

      details.dataset.loaded = 'true';
    };

    const summary = document.createElement('summary');
    summary.textContent = `${ctx.gymLog.completedSessions.length} completed sessions`;

    details.append(summary);
    container.append(details);
  }

  return container;
}

function renderTemplateContainer(ctx: RenderContext): HTMLDivElement {
  // Create main container
  const container = document.createElement('div');
  container.className = 'container';

  const header = document.createElement('h3');
  header.className = 'container-header';
  header.textContent = 'Plans';

  const topButtonRow = document.createElement('div');
  topButtonRow.className = 'top-button-row';

  const createButton = document.createElement('button');
  createButton.textContent = 'Create';
  createButton.onclick = () => {
    createAndEditTemplate(ctx);
  };

  const loadButton = document.createElement('button');
  loadButton.textContent = 'Load...';
  loadButton.onclick = () => loadTemplateFromUrlPrompt();

  topButtonRow.append(createButton, loadButton);
  container.append(header, topButtonRow);

  // Create details element for existing templates
  if (ctx.gymLog.sessionTemplates.length > 0) {
    const details = document.createElement('details');
    details.className = 'content-details';

    details.ontoggle = async () => {
      if (!details.open) {
        return;
      }
      // Protect against multiple append
      if (details.dataset.loaded === 'true') return;

      const templateList = renderTemplateList(ctx);
      details.appendChild(templateList);

      details.dataset.loaded = 'true'; // Mark as loaded
    };

    // Create summary
    const summary = document.createElement('summary');
    summary.textContent = `${ctx.gymLog.sessionTemplates.length} session plans`;
    details.append(summary);
    container.append(details);
  }
  return container;
}

function renderExerciseLibrary(ctx: RenderContext): HTMLDivElement {
  // Create main container
  const container = document.createElement('div');
  container.className = 'container';

  const header = document.createElement('h3');
  header.className = 'container-header';
  header.textContent = 'Exercise Library';

  const topButtonRow = document.createElement('div');
  topButtonRow.className = 'top-button-row';

  const exerciseNameInput = createExerciseNameInput();

  const addExerciseBtn = document.createElement('button');
  addExerciseBtn.textContent = 'Add Exercise';
  addExerciseBtn.onclick = () => {
    getOrCreateExerciseDocUrl(ctx, exerciseNameInput.value);
  };

  const loadButton = document.createElement('button');
  loadButton.textContent = 'Load...';
  loadButton.onclick = () => loadExerciseFromUrlPrompt();

  topButtonRow.append(exerciseNameInput, addExerciseBtn, loadButton);
  container.append(header, topButtonRow);

  // Create details element for existing exercises
  if (ctx.gymLog.exerciseLibrary.length > 0) {
    const details = document.createElement('details');
    details.className = 'content-details';

    details.ontoggle = () => {
      if (!details.open) {
        return;
      }
      // Protect against multiple append
      if (details.dataset.loaded === 'true') return;

      const exerciseList = renderExerciseList(ctx);
      details.appendChild(exerciseList);

      details.dataset.loaded = 'true'; // Mark as loaded
    };

    // Create summary
    const summary = document.createElement('summary');
    summary.textContent = `${ctx.gymLog.exerciseLibrary.length} exercises`;
    details.append(summary);
    container.append(details);
  }
  return container;
}

// Helper function to create form rows
function createFormRow(): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'form-row';
  return row;
}

function renderEditor<T extends Session | SessionTemplate | ExerciseDocument>(
  ctx: RenderContext,
  doc: T,
  handle: DocHandle<T>
) {
  let templateEditor = document.getElementById('template-editor') as HTMLDivElement;
  templateEditor.style.display = 'block';
  templateEditor.innerHTML = '';

  if (isExerciseDoc(doc)) {
    templateEditor.appendChild(
      renderExerciseDocumentEditor(ctx, doc, handle as DocHandle<ExerciseDocument>)
    );
  } else {
    templateEditor.appendChild(
      renderSessionEditor(ctx, doc, handle as DocHandle<Exclude<T, ExerciseDocument>>)
    );
  }
}

function renderSessionEditor(
  ctx: RenderContext,
  sessionDoc: Session | SessionTemplate,
  sessionHandle: DocHandle<Session | SessionTemplate>
) {
  // Create header
  const headerRow = createFormRow();
  const header = document.createElement('label');
  header.className = 'container-header';
  header.textContent = isSessionTemplate(sessionDoc) ? 'Edit Plan: ' : 'Edit Session';

  headerRow.append(header);

  if (isSessionTemplate(sessionDoc)) {
    const nameInput = document.createElement('input') as HTMLInputElement;
    nameInput.type = 'text';
    nameInput.id = 'template-name-input';
    nameInput.value = sessionDoc.name;
    nameInput.placeholder = 'Push Day';
    nameInput.addEventListener('blur', () => {
      sessionHandle.change((d: any) => {
        if (isSessionTemplate(d)) {
          d.name = nameInput.value;
        }
      });
    });
    headerRow.append(nameInput);
  }

  // Create exercises container
  const exercisesBuilder = document.createElement('div');
  exercisesBuilder.id = 'template-exercises-builder';

  sessionDoc.exercises.forEach((exerciseTemplate, index) => {
    exercisesBuilder.appendChild(
      renderExerciseEditor(ctx, sessionDoc, sessionHandle, exerciseTemplate, index)
    );
  });

  // Initialize sortable for exercises
  Sortable.create(exercisesBuilder, {
    animation: 150,
    onEnd: (evt) => {
      const oldIndex = evt.oldIndex!;
      const newIndex = evt.newIndex!;

      if (oldIndex == newIndex) {
        return;
      }

      sessionHandle.change((d: Session | SessionTemplate) => {
        // Deep copy the exercise
        const exerciseToMove = JSON.parse(JSON.stringify(d.exercises[oldIndex]));
        // Remove and insert
        d.exercises.splice(oldIndex, 1);
        d.exercises.splice(newIndex, 0, exerciseToMove);
      });
    },
  });

  const addExerciseRow = createFormRow();

  const exerciseNameInput = createExerciseNameInput();

  const addExerciseBtn = document.createElement('button');
  addExerciseBtn.textContent = 'Add Exercise';
  addExerciseBtn.onclick = () => {
    const exerciseUrl = getOrCreateExerciseDocUrl(ctx, exerciseNameInput.value);
    if (exerciseUrl) {
      addExercise(sessionHandle, {
        docUrl: exerciseUrl,
        sets: [{}],
        notes: '',
      });
    }
  };

  const saveBtn = document.createElement('button');
  saveBtn.textContent = 'Done';
  saveBtn.className = 'ok-btn';
  saveBtn.onclick = () => stopEditing(ctx);

  addExerciseRow.append(exerciseNameInput, addExerciseBtn);

  // Assemble the editor
  const editorDiv = document.createElement('div');
  editorDiv.append(headerRow, exercisesBuilder, addExerciseRow, saveBtn);
  return editorDiv;
}

function createNotesSection(
  doc: ExerciseDocument,
  handle: DocHandle<ExerciseDocument>,
  userId: string
): HTMLDivElement {
  const notesSection = document.createElement('div');
  notesSection.className = 'form-section';

  const notesLabel = document.createElement('label');
  notesLabel.textContent = 'Notes';
  notesLabel.className = 'field-label';
  notesLabel.htmlFor = 'exercise-notes-input';

  const notesTextarea = document.createElement('textarea') as HTMLTextAreaElement;
  notesTextarea.id = 'exercise-notes-input';
  notesTextarea.className = 'notes-textarea';
  notesTextarea.value = doc.notes || '';
  notesTextarea.placeholder = 'Add exercise notes, instructions, or tips...';
  notesTextarea.rows = 4;

  // Auto-resize functionality
  notesTextarea.addEventListener('input', () => {
    notesTextarea.style.height = 'auto';
    notesTextarea.style.height = notesTextarea.scrollHeight + 'px';
  });

  notesTextarea.addEventListener('blur', () => {
    handle.change((d: ExerciseDocument) => {
      d.notes = notesTextarea.value;
      d.lastEditedAt = new Date().toISOString();
      d.lastEditedBy = userId;
    });
  });

  notesSection.append(notesLabel, notesTextarea);
  return notesSection;
}

function renderExerciseDocumentEditor(
  ctx: RenderContext,
  doc: ExerciseDocument,
  handle: DocHandle<ExerciseDocument>
): HTMLDivElement {
  const editorDiv = document.createElement('div');
  // Create header
  const headerRow = createFormRow();
  const header = document.createElement('label');
  header.className = 'container-header';
  header.textContent = 'Edit Exercise';
  headerRow.append(header);

  const nameInput = createExerciseNameInput(doc.name);
  nameInput.addEventListener('blur', () => {
    handle.change((d: ExerciseDocument) => {
      d.name = nameInput.value;
      d.lastEditedAt = new Date().toISOString();
      d.lastEditedBy = ctx.gymLog.userId;
    });
  });

  headerRow.append(nameInput);

  // Done button
  const doneRow = createFormRow();
  const doneBtn = document.createElement('button');
  doneBtn.textContent = 'Done';
  doneBtn.className = 'ok-btn';
  doneBtn.onclick = () => stopEditing(ctx);

  doneRow.append(doneBtn);

  // Assemble the editor
  editorDiv.append(
    headerRow,
    renderExerciseMetaData(doc),
    createNotesSection(doc, handle, ctx.gymLog.userId),
    renderTagsEditor(doc, handle, ctx.gymLog.userId),
    doneRow
  );
  return editorDiv;
}

function createExerciseNameInput(value: string = ''): HTMLInputElement {
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'exercise-name-input';
  nameInput.placeholder = 'Start typing...';
  nameInput.value = value;
  nameInput.setAttribute('list', 'exercise-suggestions');
  return nameInput;
}

function getExerciseName(ctx: RenderContext, url: AutomergeUrl): string {
  return ctx.exerciseInfoCache[url].name;
}

function getOrCreateExerciseDocUrl(ctx: RenderContext, exerciseName: string): AutomergeUrl | null {
  if (!exerciseName.trim()) {
    alert('Please enter an exercise name!');
    return null;
  }

  const maybeUrl = (Object.keys(ctx.exerciseInfoCache) as AutomergeUrl[]).find(
    (url) => ctx.exerciseInfoCache[url].name == exerciseName
  );

  if (maybeUrl) {
    return maybeUrl;
  }

  const now = new Date().toISOString();

  const newExerciseDocHandle = repo.create<ExerciseDocument>({
    name: exerciseName,
    createdAt: now,
    lastEditedAt: now,
    createdBy: ctx.gymLog.userId,
    lastEditedBy: ctx.gymLog.userId,
    notes: '',
    tags: [],
  });

  ctx.gymLogHandle.change((d: GymLog) => {
    d.exerciseLibrary.push(newExerciseDocHandle.url);
  });

  return newExerciseDocHandle.url;
}

function renderExerciseEditor(
  ctx: RenderContext,
  doc: Session | SessionTemplate,
  sessionHandle: DocHandle<Session | SessionTemplate>,
  exercise: Exercise,
  exerciseIndex: number
): HTMLDivElement {
  const exerciseId = `template-exercise-${exerciseIndex}`;
  const exerciseDiv = document.createElement('div');
  exerciseDiv.className = 'template-exercise';

  const exerciseHeader = createFormRow();

  const nameLabel = document.createElement('label');
  nameLabel.textContent = 'Exercise Name:';

  const nameInput = createExerciseNameInput(ctx.exerciseInfoCache[exercise.docUrl].name);
  nameInput.addEventListener('blur', () => {
    sessionHandle.change((d: Session | SessionTemplate) => {
      const exerciseUrl = getOrCreateExerciseDocUrl(ctx, nameInput.value);
      if (exerciseUrl) {
        d.exercises[exerciseIndex].docUrl = exerciseUrl;
      }
    });
  });

  // Add close button in top right corner
  const removeButton = document.createElement('button');
  removeButton.className = 'close-btn';
  removeButton.textContent = '×';
  removeButton.title = 'Remove exercise';
  removeButton.onclick = () => {
    sessionHandle.change((d) => {
      d.exercises.splice(exerciseIndex, 1);
    });
  };

  exerciseHeader.append(nameLabel, nameInput);

  // Create the sets container section
  const setsContainerDiv = document.createElement('div');
  setsContainerDiv.className = 'template-sets-container';

  const setsLabel = document.createElement('strong');
  setsLabel.textContent = 'Sets:';

  const setsListDiv = document.createElement('div');
  setsListDiv.className = 'template-sets-list';
  setsListDiv.id = `${exerciseId}-sets`;

  exercise.sets.forEach((setTemplate, setIndex) => {
    setsListDiv.appendChild(
      renderSetEditor(doc, sessionHandle, ctx.gymLog.userId, setTemplate, exerciseIndex, setIndex)
    );
  });

  // Initialize sortable for sets within this exercise
  Sortable.create(setsListDiv, {
    animation: 150,
    onEnd: (evt) => {
      const oldIndex = evt.oldIndex!;
      const newIndex = evt.newIndex!;

      if (oldIndex == newIndex) {
        return;
      }

      sessionHandle.change((d: Session | SessionTemplate) => {
        const exercise = d.exercises[exerciseIndex];
        // Create a shallow copy using spread
        const setToMove = JSON.parse(JSON.stringify(exercise.sets[oldIndex]));
        // Remove and insert
        exercise.sets.splice(oldIndex, 1);
        exercise.sets.splice(newIndex, 0, setToMove);
      });
    },
  });

  const addSetButton = document.createElement('button');
  addSetButton.textContent = 'Add Set';
  addSetButton.style.marginTop = '5px';
  addSetButton.onclick = () => addSetToExercise(sessionHandle, exerciseIndex);

  setsContainerDiv.append(setsLabel, setsListDiv, addSetButton);

  exerciseDiv.append(exerciseHeader, setsContainerDiv, removeButton);
  return exerciseDiv;
}

function renderSetEditor(
  doc: Session | SessionTemplate,
  handle: DocHandle<Session | SessionTemplate>,
  userId: string,
  set: ExerciseSet,
  exerciseIndex: number,
  setIndex: number
): HTMLDivElement {
  const displayWeight = set.weight_kg
    ? convertKgToDisplayUnit(set.weight_kg, set.weightDisplayUnit || 'kg')
    : 0;

  const displayDuration = set.duration_seconds
    ? convertSecondsToDisplayUnit(set.duration_seconds, set.durationDisplayUnit || 'm')
    : 0;

  const formElements: SetLogFormElements = {
    weight: createWeightInput(displayWeight),
    weightUnit: createWeightUnitSelect(set.weightDisplayUnit || 'kg'),
    reps: createRepsInput(set.reps || 0),
    duration: createDurationInput(displayDuration),
    durationUnit: createDurationUnitSelect(set.durationDisplayUnit || 'm'),
    notes: createNotesInput(set.notes || ''),
    performedBy: createPerformerSelect(),
  };

  const updateSetFromForm = () => {
    handle.change((d: Session | SessionTemplate) => {
      const setData = createSetDataFromForm(formElements, userId);
      if (setData) {
        // Preserve the original loggedAt, loggedBy, performedBy if they exist
        const originalSet = d.exercises[exerciseIndex].sets[setIndex];
        d.exercises[exerciseIndex].sets[setIndex] = {
          ...setData,
          loggedAt: originalSet.loggedAt || setData.loggedAt,
          loggedBy: originalSet.loggedBy || setData.loggedBy,
          performedBy: originalSet.performedBy || setData.performedBy,
        };
      }
    });
  };

  formElements.weight.addEventListener('blur', updateSetFromForm);
  formElements.weightUnit.addEventListener('change', updateSetFromForm);
  formElements.reps.addEventListener('blur', updateSetFromForm);
  formElements.duration.addEventListener('blur', updateSetFromForm);
  formElements.durationUnit.addEventListener('change', updateSetFromForm);
  formElements.notes.addEventListener('blur', updateSetFromForm);
  formElements.performedBy!.addEventListener('change', updateSetFromForm);

  // Create form layout
  const setDiv = createSetInputLayout(formElements, doc, userId);

  // Add close button in top right corner
  const removeSetBtn = document.createElement('button');
  removeSetBtn.className = 'close-btn';
  removeSetBtn.textContent = '×';
  removeSetBtn.title = 'Remove set';
  removeSetBtn.onclick = () => {
    handle.change((d: Session | SessionTemplate) => {
      d.exercises[exerciseIndex].sets.splice(setIndex, 1);
    });
  };
  setDiv.append(removeSetBtn);
  return setDiv;
}

function addExercise(handle: DocHandle<Session | SessionTemplate>, exercise: Exercise): void {
  handle.change((d: Session | SessionTemplate) => {
    d.exercises.push(exercise);
  });
}

function addSetToExercise(
  handle: DocHandle<Session | SessionTemplate>,
  exerciseIndex: number,
  set?: ExerciseSet
): void {
  handle.change((d: Session | SessionTemplate) => {
    d.exercises[exerciseIndex].sets.push(set ? set : {});
  });
}

function renderParticipantsList(session: Session): HTMLSpanElement {
  const participantsList = document.createElement('span');
  participantsList.className = 'info-item';

  let participantsString = Object.entries(session.participants)
    .map(([_, info]) => `${info.displayName}${isActive(info) ? '' : ` (left)`}`)
    .join(', ');

  participantsList.textContent = `Participants: ${participantsString}`;
  return participantsList;
}

function renderSessionInfo(ctx: RenderContext, session: Session): HTMLDivElement {
  const sessionInfoDiv = document.createElement('div');
  sessionInfoDiv.className = 'info-container';

  const startTimeSpan = document.createElement('span');
  const startedAt = new Date(session.startedAt);
  startTimeSpan.className = 'info-item';
  startTimeSpan.textContent = `Started: ${startedAt.toLocaleString()}`;

  if (session.template) {
    const templateInfo = document.createElement('span');
    templateInfo.className = 'info-item';
    templateInfo.textContent = `From Template: ${ctx.templateCache[session.template].doc().name}`;
    sessionInfoDiv.append(templateInfo);
  }

  sessionInfoDiv.append(renderParticipantsList(session), startTimeSpan);
  return sessionInfoDiv;
}

function renderExerciseMetaData(exercise: ExerciseDocument): HTMLDivElement {
  const metadataDiv = document.createElement('div');
  metadataDiv.className = 'info-container';

  const createdSpan = document.createElement('span');
  const createdAt = new Date(exercise.createdAt);
  createdSpan.className = 'info-item';
  createdSpan.textContent = `Created: ${createdAt.toLocaleString()}`;
  metadataDiv.appendChild(createdSpan);

  if (exercise.lastEditedAt !== exercise.createdAt) {
    const lastEditedSpan = document.createElement('span');
    const lastEditedAt = new Date(exercise.lastEditedAt);
    lastEditedSpan.className = 'info-item';
    lastEditedSpan.textContent = `Last edited: ${lastEditedAt.toLocaleString()}`;
    metadataDiv.appendChild(lastEditedSpan);
  }

  const creatorSpan = document.createElement('span');
  creatorSpan.className = 'info-item';
  creatorSpan.textContent = `Created by: ${exercise.createdBy}`;
  metadataDiv.appendChild(creatorSpan);

  if (exercise.lastEditedBy !== exercise.createdBy) {
    const editorSpan = document.createElement('span');
    editorSpan.className = 'info-item';
    editorSpan.textContent = `Last edited by: ${exercise.lastEditedBy}`;
    metadataDiv.appendChild(editorSpan);
  }
  return metadataDiv;
}

function renderExerciseInfo(exercise: ExerciseDocument): HTMLDivElement {
  const exerciseInfoDiv = document.createElement('div');
  exerciseInfoDiv.className = 'info-container';

  // Exercise name header
  const nameHeader = document.createElement('h3');
  nameHeader.className = 'exercise-name';
  nameHeader.textContent = exercise.name;
  exerciseInfoDiv.append(nameHeader);

  const metaDataDiv = renderExerciseMetaData(exercise);
  metaDataDiv.appendChild(renderTags(exercise));
  exerciseInfoDiv.appendChild(metaDataDiv);

  if (exercise.notes && exercise.notes.trim()) {
    const notesDiv = document.createElement('div');
    notesDiv.className = 'exercise-notes-section';

    const notesLabel = document.createElement('h4');
    notesLabel.textContent = 'Notes';
    notesLabel.className = 'exercise-notes-label';

    const notesContent = document.createElement('p');
    notesContent.className = 'exercise-notes-content';
    notesContent.textContent = exercise.notes;

    notesDiv.appendChild(notesLabel);
    notesDiv.appendChild(notesContent);
    exerciseInfoDiv.appendChild(notesDiv);
  }
  return exerciseInfoDiv;
}

function renderTags(doc: ExerciseDocument): HTMLDivElement {
  const tagsContainer = document.createElement('div');
  tagsContainer.className = 'tags-container';

  doc.tags.forEach((tag) => {
    const tagDiv = document.createElement('div');
    tagDiv.className = 'tag';

    const tagSpan = document.createElement('span');
    tagSpan.className = 'tag-label';
    tagSpan.textContent = tag;
    tagDiv.appendChild(tagSpan);
    tagsContainer.appendChild(tagDiv);
  });

  return tagsContainer;
}

function renderTagsEditor(
  doc: ExerciseDocument,
  handle: DocHandle<ExerciseDocument>,
  userId: string
): HTMLDivElement {
  const tagEditorContainer = document.createElement('div');
  const tagContainer = document.createElement('div');
  tagContainer.className = 'tags-container';

  doc.tags.forEach((tag) => {
    const tagDiv = document.createElement('div');
    tagDiv.className = 'tag';

    const tagSpan = document.createElement('span');
    tagSpan.className = 'tag-label';
    tagSpan.textContent = tag;
    tagDiv.appendChild(tagSpan);

    const removeTagBtn = document.createElement('button');
    removeTagBtn.className = 'btn-remove-tag';
    removeTagBtn.textContent = 'x';
    removeTagBtn.setAttribute('aria-label', `Remove ${tag} tag`);
    removeTagBtn.onclick = () => {
      handle.change((d: ExerciseDocument) => {
        d.tags = d.tags.filter((t) => t !== tag);
      });
    };

    tagDiv.appendChild(removeTagBtn);
    tagContainer.appendChild(tagDiv);
  });

  const tagInputRow = createFormRow();
  const tagInput = createTextInput('', 'New Tag...', 'exercise-name-input');
  const addTagBtn = document.createElement('button');
  addTagBtn.textContent = 'Add Tag';
  addTagBtn.className = 'ok-btn';
  addTagBtn.onclick = () => {
    handle.change((d: ExerciseDocument) => {
      const newTag = tagInput.value.trim();
      if (!d.tags.includes(newTag)) {
        d.tags.push(tagInput.value);
        d.lastEditedAt = new Date().toISOString();
        d.lastEditedBy = userId;
      }
    });
  };
  tagInputRow.append(tagInput, addTagBtn);

  tagEditorContainer.append(tagContainer, tagInputRow);

  return tagEditorContainer;
}

function renderActiveSession(ctx: RenderContext) {
  if (!ctx.activeSessionHandle) {
    return;
  }
  const activeSessionHandle = ctx.activeSessionHandle;
  const activeSessionDiv = document.getElementById('active-session-div')! as HTMLDivElement;
  activeSessionDiv.style.display = 'block';
  activeSessionDiv.innerHTML = '';

  // Create header
  const header = document.createElement('div');
  header.id = 'active-session-header';
  header.style.cssText = 'display: flex; align-items: center; gap: 10px;';

  const title = document.createElement('h2');
  title.textContent = 'Current Session';

  const copyBtn = document.createElement('button');
  copyBtn.className = 'copy-btn';
  copyBtn.textContent = 'Share';
  copyBtn.addEventListener('click', () =>
    copyToClipboard(
      activeSessionHandle.url,
      'Session share URL copied to clipboard',
      'Copy the session share URL: '
    )
  );

  header.append(title, copyBtn);

  // Create session info
  const session = activeSessionHandle.doc();
  const sessionInfo = renderSessionInfo(ctx, session);

  // Create main content based on session type
  let mainContent: HTMLDivElement;
  if (ctx.activeSessionTemplateHandle) {
    mainContent = renderTemplateBasedSessionContent(
      ctx,
      activeSessionHandle,
      ctx.activeSessionTemplateHandle.doc()
    );
  } else {
    mainContent = renderFreeFormSessionContent(ctx, session, activeSessionHandle);
  }

  activeSessionDiv.append(header, sessionInfo, mainContent);
}

function renderTemplateBasedSessionContent(
  ctx: RenderContext,
  sessionHandle: DocHandle<Session>,
  template: SessionTemplate
): HTMLDivElement {
  const session = sessionHandle.doc();
  const contentDiv = document.createElement('div');

  // Template name display
  const templateInfo = document.createElement('div');
  templateInfo.innerHTML = `Template: <span>${template.name}</span>`;

  // Exercises container
  const exercisesContainer = document.createElement('div');

  template.exercises.forEach((exerciseTemplate) => {
    const templateName = getExerciseName(ctx, exerciseTemplate.docUrl);

    const exerciseDiv = document.createElement('div');
    exerciseDiv.className = 'template-exercise-container';
    exerciseDiv.style.cssText =
      'margin: 20px 0; padding: 15px; border: 2px solid #ddd; border-radius: 8px; background: #f9f9f9;';

    const exerciseTitle = document.createElement('h3');
    exerciseTitle.textContent = templateName;
    exerciseDiv.appendChild(exerciseTitle);

    const completedExercise = session.exercises.find(
      (ex) => getExerciseName(ctx, ex.docUrl) === templateName
    );
    const completedSets = completedExercise?.sets || [];

    exerciseTemplate.sets.forEach((setTemplate, setIndex) => {
      const setDiv = document.createElement('div');
      const isCompleted = setIndex < completedSets.length;

      setDiv.className = 'template-set';
      setDiv.style.cssText = `margin: 10px 0; padding: 15px; border: 1px solid ${
        isCompleted ? '#28a745' : '#ccc'
      }; border-radius: 5px; background: ${isCompleted ? '#d4edda' : 'white'};`;

      if (!isCompleted) {
        const setForm = createTemplateSetForm(
          ctx,
          setTemplate,
          templateName,
          session,
          sessionHandle,
          ctx.gymLog.userId
        );
        setDiv.appendChild(setForm);
      } else {
        // Show completed set info
        const completedInfo = createCompletedSetDisplay(completedSets[setIndex], session);
        setDiv.appendChild(completedInfo);
      }

      exerciseDiv.appendChild(setDiv);
    });

    exercisesContainer.appendChild(exerciseDiv);
  });

  const completeButton = document.createElement('button');
  completeButton.textContent = 'Complete Session';
  completeButton.className = 'ok-btn';
  completeButton.addEventListener('click', () => completeSession(ctx));

  contentDiv.append(templateInfo, exercisesContainer, completeButton);
  return contentDiv;
}

function createWeightInput(value: number): HTMLInputElement {
  return createNumberInput(value, 'set-input-field set-input-field--weight');
}
function createRepsInput(value: number): HTMLInputElement {
  return createNumberInput(value, 'set-input-field set-input-field--reps');
}
function createDurationInput(value: number): HTMLInputElement {
  return createNumberInput(value, 'set-input-field set-input-field--duration');
}

function createDurationUnitSelect(value: string): HTMLSelectElement {
  return createSelectInput(['s', 'm', 'h'], value, 'set-input-select');
}

function createWeightUnitSelect(value: string): HTMLSelectElement {
  return createSelectInput(['kg', 'lb'], value, 'set-input-select');
}

function createNotesInput(value?: string): HTMLInputElement {
  return createTextInput(
    value || '',
    'Optional notes...',
    'set-input-field set-input-field--notes'
  );
}

function createSetInputLayout(
  formElements: SetLogFormElements,
  session: Session | SessionTemplate,
  userId: string
): HTMLDivElement {
  const form = document.createElement('div');
  form.className = 'container';

  const setInputsRow = document.createElement('div');
  setInputsRow.className = 'set-input-row';

  const weightGroup = createInputGroup('🏋️', [formElements.weight, formElements.weightUnit]);
  const repsGroup = createInputGroup(' x ', [formElements.reps]);
  const durationGroup = createInputGroup('⏱️', [formElements.duration, formElements.durationUnit]);

  setInputsRow.append(weightGroup, repsGroup, durationGroup);

  const notesRow = document.createElement('div');
  notesRow.className = 'set-input-row';
  const notesGroup = createInputGroup('📝', [formElements.notes]);
  notesRow.append(notesGroup);

  form.append(setInputsRow, notesRow);

  if (isSession(session)) {
    const participantOptions = generateParticipantOptions(session, userId);
    if (participantOptions.length > 1) {
      const performerSelectGroup = createInputGroup('Performed by:', [formElements.performedBy!]);
      performerSelectGroup.append(...participantOptions);
      form.append(performerSelectGroup);
    }
  }
  return form;
}

function createTemplateSetForm(
  ctx: RenderContext,
  setTemplate: ExerciseSet,
  exerciseName: string,
  session: Session,
  sessionHandle: DocHandle<Session>,
  userId: string
): HTMLDivElement {
  const formContainer = document.createElement('div');
  formContainer.style.cssText = 'display: flex; align-items: center; gap: 15px;';

  // Checkbox
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.style.cssText = 'transform: scale(1.5); flex-shrink: 0;';

  // Create form inputs (reuse your existing input creation logic)
  const formElements: SetLogFormElements = {
    weight: createWeightInput(setTemplate.weight_kg || 0),
    weightUnit: createWeightUnitSelect(setTemplate.weightDisplayUnit || 'kg'),
    reps: createRepsInput(setTemplate.reps || 0),
    duration: createDurationInput(
      setTemplate.duration_seconds ? Math.floor(setTemplate.duration_seconds / 60) : 0
    ),
    durationUnit: createDurationUnitSelect(setTemplate.durationDisplayUnit || 'm'),
    notes: createNotesInput(setTemplate.notes),
  };

  const inputsContainer = createSetInputLayout(formElements, session, userId);
  inputsContainer.style.marginBottom = '0rem'; // Override style for better spacing inside checkbox container

  // Checkbox handler
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) {
      // Capture the current input
      const setData = createSetDataFromForm(formElements, userId);
      if (!setData) {
        return;
      }
      // This might trigger a re-render via adding a new exerciseUrl to the mainDoc.
      const exerciseUrl = getOrCreateExerciseDocUrl(ctx, exerciseName);
      if (!exerciseUrl) {
        return;
      }
      logSet(setData, exerciseUrl, sessionHandle);
      // Re-render this section or mark as completed
      formContainer.style.display = 'none'; // Simple approach
    }
  });

  formContainer.append(checkbox, inputsContainer);
  return formContainer;
}

function createNumberInput(value: number, className?: string): HTMLInputElement {
  const input = document.createElement('input');

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);

  if (isIOS) {
    // iOS: Use text input to get raw access to user input
    input.type = 'text';
    input.inputMode = 'decimal';
    input.pattern = '[0-9]*[.,]?[0-9]*';
  } else {
    // Other platforms: Use number input
    input.type = 'number';
    input.step = '0.5';
    input.lang = 'en-150'; // Support both , and . separators
  }

  input.value = value.toString();
  if (className) input.className = className;
  return input;
}

function parseNumberInputValue(input: HTMLInputElement): number | null {
  if (input.type === 'number') {
    // For number inputs, use valueAsNumber
    return isNaN(input.valueAsNumber) ? null : input.valueAsNumber;
  } else {
    // For text inputs (iOS), normalize comma to period
    const normalized = input.value.replace(',', '.');
    const parsed = parseFloat(normalized);
    return isNaN(parsed) ? null : parsed;
  }
}

function createSelectInput(
  options: string[],
  selected: string,
  className?: string
): HTMLSelectElement {
  const select = document.createElement('select');
  if (className) select.className = className;

  options.forEach((option) => {
    const optionElement = document.createElement('option');
    optionElement.value = option;
    optionElement.textContent = option;
    optionElement.selected = option === selected;
    select.appendChild(optionElement);
  });
  return select;
}

function createTextInput(value: string, placeholder: string, className?: string): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = value;
  input.placeholder = placeholder;
  if (className) input.className = className;
  return input;
}

function createPerformerSelect(): HTMLSelectElement {
  const select = document.createElement('select');
  select.className = 'set-input-select';
  return select;
}

function createInputGroup(label: string, inputs: HTMLElement[]): HTMLDivElement {
  const group = document.createElement('div');
  group.className = 'set-input-group';

  const labelElement = document.createElement('label');
  labelElement.textContent = label;
  labelElement.className = 'set-input-label';

  group.append(labelElement, ...inputs);
  return group;
}

function createCompletedSetDisplay(completedSet: ExerciseSet, session: Session): HTMLDivElement {
  const container = document.createElement('div');
  container.style.cssText = 'display: flex; align-items: center; gap: 15px;';

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = true;
  checkbox.disabled = true;
  checkbox.style.cssText = 'transform: scale(1.5); flex-shrink: 0;';

  const completedInfo = document.createElement('div');
  completedInfo.style.cssText = 'color: #6c757d; font-style: italic;';
  completedInfo.innerHTML = `
        Completed: ${formatExerciseSet(completedSet)}
        by ${session.participants[completedSet.performedBy!]?.displayName}
        at ${new Date(completedSet.loggedAt!).toLocaleTimeString()}
    `;

  container.append(checkbox, completedInfo);
  return container;
}

function renderFreeFormSessionContent(
  ctx: RenderContext,
  session: Session,
  sessionHandle: DocHandle<Session>
): HTMLDivElement {
  const contentDiv = document.createElement('div');

  const exerciseNameInput = createExerciseNameInput();

  contentDiv.append(createInputGroup('Exercise: ', [exerciseNameInput]));

  // Create form elements using helper functions
  const formElements: SetLogFormElements = {
    weight: createWeightInput(0),
    weightUnit: createWeightUnitSelect('kg'),
    reps: createRepsInput(0),
    duration: createDurationInput(0),
    durationUnit: createDurationUnitSelect('m'),
    notes: createNotesInput(''),
    performedBy: createPerformerSelect(),
  };

  const form = createSetInputLayout(formElements, session, ctx.gymLog.userId);

  const logSetButton = document.createElement('button');
  logSetButton.textContent = 'Log Set';
  logSetButton.addEventListener('click', () => {
    // Capture the current input
    const setData = createSetDataFromForm(formElements, ctx.gymLog.userId);
    if (!setData) {
      return;
    }
    // This might trigger a re-render via adding a new exerciseUrl to the mainDoc.
    const exerciseUrl = getOrCreateExerciseDocUrl(ctx, exerciseNameInput.value);
    if (!exerciseUrl) {
      return;
    }
    logSet(setData, exerciseUrl, sessionHandle);
  });

  form.append(logSetButton);

  const completeButton = document.createElement('button');
  completeButton.textContent = 'Done';
  completeButton.style.background = '#28a745';
  completeButton.addEventListener('click', () => completeSession(ctx));

  // Exercises display
  const completedExercisesContainer = document.createElement('div');
  session.exercises.forEach(async (exercise) => {
    completedExercisesContainer.appendChild(renderExerciseDisplay(ctx, exercise, session));
  });

  contentDiv.append(form, completeButton, completedExercisesContainer);
  return contentDiv;
}

function renderExerciseDisplay(
  ctx: RenderContext,
  exercise: Exercise,
  doc: Session | SessionTemplate
): HTMLDivElement {
  const exerciseDiv = document.createElement('div');
  exerciseDiv.className = 'exercise';

  const exerciseTitle = document.createElement('h3');
  exerciseTitle.className = 'container-header';
  exerciseTitle.textContent = getExerciseName(ctx, exercise.docUrl);
  exerciseDiv.appendChild(exerciseTitle);

  if (isSession(doc)) {
    exercise.sets.forEach((set, index) => {
      exerciseDiv.appendChild(renderCompletedSet(set, index, doc));
    });
  } else {
    exercise.sets.forEach((set, index) => {
      exerciseDiv.appendChild(renderPlannedSet(set, index));
    });
  }

  return exerciseDiv;
}

function renderCompletedSet(set: ExerciseSet, index: number, session: Session): HTMLDivElement {
  const setDiv = document.createElement('div');
  setDiv.style.cssText =
    'border-left: 4px solid #28a745; background: #f8fff9; padding: 10px; margin: 5px 0;';

  const setInfo = formatExerciseSet(set);
  const performedByName = session.participants[set.performedBy!]?.displayName || 'Unknown User';
  const loggedByName = set.loggedBy
    ? session.participants[set.loggedBy]?.displayName || 'Unknown User'
    : performedByName;

  const performedInfo = performedByName !== loggedByName ? ` (logged by ${loggedByName})` : '';

  const setInfoSpan = document.createElement('span');
  setInfoSpan.style.cssText = 'font-weight: bold; color: #155724;';
  setInfoSpan.textContent = `✓ Set ${index + 1}: ${setInfo}${performedInfo}`;

  const timeInfoSpan = document.createElement('span');
  timeInfoSpan.style.cssText = 'color: #6c757d; font-size: 0.9em; margin-left: 10px;';
  const loggedTime = new Date(set.loggedAt!).toLocaleTimeString();
  timeInfoSpan.textContent = `${performedByName} @ ${loggedTime}`;

  setDiv.append(setInfoSpan, timeInfoSpan);

  if (set.notes) {
    const notesDiv = document.createElement('div');
    notesDiv.style.cssText = 'font-style: italic; color: #666; margin-top: 5px;';
    notesDiv.textContent = `Notes: ${set.notes}`;
    setDiv.appendChild(notesDiv);
  }
  return setDiv;
}

function renderPlannedSet(set: any, index: number): HTMLDivElement {
  const setDiv = document.createElement('div');
  setDiv.style.cssText =
    'border-left: 4px solid #6c757d; background: #f8f9fa; padding: 10px; margin: 5px 0;';

  const setInfoSpan = document.createElement('span');
  setInfoSpan.style.cssText = 'color: #6c757d;';

  const plannedInfo = formatPlannedSet(set);
  setInfoSpan.textContent = `Set ${index + 1}: ${plannedInfo}`;

  setDiv.appendChild(setInfoSpan);

  if (set.notes) {
    const notesDiv = document.createElement('div');
    notesDiv.style.cssText = 'font-style: italic; color: #6c757d; margin-top: 5px;';
    notesDiv.textContent = `${set.notes}`;
    setDiv.appendChild(notesDiv);
  }
  return setDiv;
}

function formatPlannedSet(set: ExerciseSet): string {
  const parts = [];

  if (set.weight_kg !== undefined) {
    parts.push(`${set.weight_kg}kg`);
  }

  if (set.reps !== undefined) {
    parts.push(`${set.reps} reps`);
  }

  if (set.duration_seconds !== undefined) {
    const minutes = Math.floor(set.duration_seconds / 60);
    const seconds = set.duration_seconds % 60;
    if (minutes > 0) {
      parts.push(`${minutes}m${seconds > 0 ? ` ${seconds}s` : ''}`);
    } else {
      parts.push(`${seconds}s`);
    }
  }
  return parts.length > 0 ? parts.join(' × ') : 'No target specified';
}

function createSetDataFromForm(
  formElements: SetLogFormElements,
  userId: string
): ExerciseSet | null {
  const weightValue = parseNumberInputValue(formElements.weight);
  const weightUnit = formElements.weightUnit.value;
  const reps = parseNumberInputValue(formElements.reps);
  const durationValue = parseNumberInputValue(formElements.duration);
  const durationUnit = formElements.durationUnit.value;
  const notes = formElements.notes.value.trim() || undefined;
  const performedBy = formElements.performedBy ? formElements.performedBy.value : userId;

  // Convert to SI units
  const weight = weightValue ? convertWeightToKg(weightValue, weightUnit) : undefined;
  const duration = durationValue
    ? convertDurationToSeconds(durationValue, durationUnit)
    : undefined;

  if (!weight && !reps && !duration) {
    alert('Enter at least weight, reps, or duration!');
    return null;
  }

  const setData: ExerciseSet = {
    weightDisplayUnit: weightUnit,
    durationDisplayUnit: durationUnit,
    loggedAt: new Date().toISOString(),
    loggedBy: userId,
    performedBy: performedBy || userId,
  };

  if (weight) setData.weight_kg = weight;
  if (reps) setData.reps = reps;
  if (duration) setData.duration_seconds = duration;
  if (notes) setData.notes = notes;
  return setData;
}

function logSet(
  set: ExerciseSet,
  exerciseUrl: AutomergeUrl,
  sessionHandle: DocHandle<Session>
): void {
  sessionHandle.change((d: Session) => {
    let exercise = d.exercises.find((ex) => ex.docUrl === exerciseUrl);
    if (exercise) {
      exercise.sets.push(set);
    } else {
      d.exercises.push({
        docUrl: exerciseUrl,
        sets: [set],
        notes: '',
      });
    }
  });
}

function renderLoadingScreen(message: string = 'Loading your gym data...'): void {
  const loadingScreen = document.getElementById('loading-screen');

  if (loadingScreen) {
    loadingScreen.innerHTML = `
            <h2>Loading...</h2>
            <p>${message}</p>
            <div style="margin: 20px 0;">⏳ This may take a moment...</div>
        `;
    loadingScreen.style.display = 'block';
  }
}

function serialize(ctx: RenderContext): string {
  let debugInfo: any = {};

  debugInfo.mainDocument = ctx.gymLog;
  debugInfo.mainDocumentUrl = ctx.gymLogHandle.url;
  // Convert arrays to objects with URLs as keys
  debugInfo.completedSessions = Object.fromEntries(
    Object.values(ctx.sessionCache).map((handle) => [handle.url, handle.doc()])
  );

  debugInfo.sessionTemplates = Object.fromEntries(
    Object.values(ctx.templateCache).map((handle) => [handle.url, handle.doc()])
  );

  debugInfo.exerciseLibrary = Object.fromEntries(
    Object.entries(ctx.exerciseInfoCache).map(([url, info]) => [
      url,
      info.handle ? info.handle.doc() : 'unavailable',
    ])
  );

  debugInfo.activeSession = ctx.activeSession;
  debugInfo.editingDoc = ctx.editingDocHandle
    ? { url: ctx.editingDocHandle.url, value: ctx.editingDocHandle.doc() }
    : null;

  return JSON.stringify(debugInfo, null, 2);
}

function showDebugInfo(ctx: RenderContext) {
  const debugOutput = document.getElementById('debug-output') as HTMLElement;
  debugOutput.textContent = serialize(ctx);
}

function copyMainDocumentUrl(): void {
  if (!mainDocHandle) {
    alert('No document loaded');
    return;
  }
  copyToClipboard(
    mainDocHandle.url.toString(),
    'Document URL copied to clipboard. You can access your gym data from any browser by entering this URL!',
    'Copy your document URL: '
  );
}

async function copySerializedMainDocument(): Promise<void> {
  if (!mainDocHandle) {
    alert('No document loaded');
    return;
  }

  copyToClipboard(
    serialize(await createRenderContext(mainDocHandle)),
    'Gym data copied to clipboard',
    'Copy your gym data:'
  );
}

function clearData(): void {
  if (confirm('This will log you out and clear all local data. Are you sure?')) {
    if (mainDocHandle) {
      localStorage.removeItem(MAIN_DOC_URL_KEY);
    }

    mainDocHandle = null;
    scheduleRender();
  }
}

function createAndEditTemplate(ctx: RenderContext): DocHandle<SessionTemplate> {
  const now = new Date().toISOString();
  const templateHandle = repo.create<SessionTemplate>({
    name: '',
    exercises: [],
    createdBy: ctx.gymLog.userId,
    createdAt: now,
    lastEditedAt: now,
    lastEditedBy: ctx.gymLog.userId,
  });

  ctx.gymLogHandle.change((d: GymLog) => {
    d.sessionTemplates.push(templateHandle!.url);
    d.editingDocUrl = templateHandle!.url;
  });
  return templateHandle;
}

function edit(ctx: RenderContext, url: AutomergeUrl) {
  ctx.gymLogHandle.change((d: GymLog) => {
    d.editingDocUrl = url;
  });
}

function removeSessionTemplate(url: AutomergeUrl) {
  mainDocHandle?.change((d: GymLog) => {
    d.sessionTemplates = d.sessionTemplates.filter((templateUrl) => templateUrl !== url);
  });
}

function stopEditing(ctx: RenderContext): void {
  ctx.gymLogHandle.change((d: GymLog) => {
    d.editingDocUrl = null;
  });
}

function renderTemplateList(ctx: RenderContext): HTMLDivElement {
  const templateListDiv = document.createElement('div');
  templateListDiv.id = 'content-list';

  templateListDiv.append(
    ...Object.values(ctx.templateCache)
      .sort((a, b) => {
        return new Date(b.doc().lastEditedAt).getTime() - new Date(a.doc().lastEditedAt).getTime();
      })
      .map((handle) => renderDocListElement(ctx, handle.doc(), handle))
  );

  return templateListDiv;
}

function renderExerciseList(ctx: RenderContext): HTMLDivElement {
  const contentListDiv = document.createElement('div');
  contentListDiv.id = 'content-list';

  const exerciseUrls = Object.keys(ctx.exerciseInfoCache) as AutomergeUrl[];

  contentListDiv.append(
    ...exerciseUrls
      .sort((urlA, urlB) => {
        const a = ctx.exerciseInfoCache[urlA];
        const b = ctx.exerciseInfoCache[urlB];

        const aAvailable = a.handle !== null;
        const bAvailable = b.handle !== null;

        // Primary sort: availability status
        if (aAvailable !== bAvailable) {
          return aAvailable ? -1 : 1; // Available exercises first
        }

        // Secondary sort: within same availability group
        if (aAvailable) {
          // Both available: sort by most recently edited
          const aDate = new Date(a.handle!.doc().lastEditedAt).getTime();
          const bDate = new Date(b.handle!.doc().lastEditedAt).getTime();
          return bDate - aDate; // Newest first
        } else {
          // Both unavailable: sort alphabetically by name
          return a.name.localeCompare(b.name);
        }
      })
      .map((url) => renderExerciseListElement(ctx, url, ctx.exerciseInfoCache[url]))
  );

  return contentListDiv;
}

function createEditButton(ctx: RenderContext, url: AutomergeUrl): HTMLButtonElement {
  const editButton = document.createElement('button');
  editButton.textContent = 'Edit';
  editButton.className = 'btn';
  editButton.addEventListener('click', () => edit(ctx, url));
  return editButton;
}

function createShareButton(url: AutomergeUrl): HTMLButtonElement {
  const shareButton = document.createElement('button');
  shareButton.textContent = 'Share';
  shareButton.className = 'btn';
  shareButton.addEventListener('click', () =>
    copyToClipboard(url, 'Share URL copied to clipboard', 'Copy the share URL: ')
  );
  return shareButton;
}

function renderExerciseListElement(
  ctx: RenderContext,
  exerciseUrl: AutomergeUrl,
  exerciseInfo: ExerciseInfoCache
): HTMLDivElement {
  const templateDiv = document.createElement('div');
  templateDiv.className = 'list-item';

  const sessionHeader = document.createElement('div');
  sessionHeader.className = 'item-header';

  let headerContent: HTMLDivElement;
  if (exerciseInfo.handle !== null) {
    // Available exercise - render normally
    headerContent = renderExerciseInfo(exerciseInfo.handle.doc());
  } else {
    // Unavailable exercise - render minimal info
    headerContent = renderUnavailableExerciseInfo(exerciseInfo);
  }

  const buttonContainer = document.createElement('div');
  buttonContainer.className = 'item-actions';

  const editButton = createEditButton(ctx, exerciseUrl);
  const copyButton = createShareButton(exerciseUrl);

  const replaceButton = document.createElement('button');
  replaceButton.textContent = 'Replace...';
  replaceButton.onclick = () => {
    replaceExerciseFromUrlPrompt(ctx, exerciseUrl, exerciseInfo.name);
  };

  buttonContainer.append(editButton, copyButton, replaceButton);

  if (ctx.exerciseInfoCache[exerciseUrl].referencedBy.length === 0) {
    const removeButton = document.createElement('button');
    removeButton.textContent = 'Remove';
    removeButton.className = 'btn btn-danger';
    removeButton.addEventListener('click', () => {
      mainDocHandle?.change((d: GymLog) => {
        d.exerciseLibrary = d.exerciseLibrary.filter((url) => url !== exerciseUrl);
      });
    });
    buttonContainer.append(removeButton);
  }

  sessionHeader.append(headerContent, buttonContainer);
  templateDiv.append(sessionHeader);
  return templateDiv;
}

function renderUnavailableExerciseInfo(exerciseInfo: ExerciseInfoCache): HTMLDivElement {
  const exerciseInfoDiv = document.createElement('div');
  exerciseInfoDiv.className = 'info-container unavailable-exercise';

  const nameHeader = document.createElement('h3');
  nameHeader.className = 'exercise-name';
  nameHeader.textContent = exerciseInfo.name;
  nameHeader.style.color = '#666';
  exerciseInfoDiv.append(nameHeader);

  const statusDiv = document.createElement('div');
  statusDiv.className = 'info-item';
  statusDiv.textContent = 'Exercise is currently unavailable';
  statusDiv.style.color = '#666';
  statusDiv.style.fontStyle = 'italic';
  exerciseInfoDiv.appendChild(statusDiv);

  return exerciseInfoDiv;
}

function renderDocListElement(
  ctx: RenderContext,
  doc: Session | SessionTemplate,
  sessionHandle: DocHandle<Session | SessionTemplate>
): HTMLDivElement {
  const templateDiv = document.createElement('div');
  templateDiv.className = 'list-item';

  const sessionHeader = document.createElement('div');
  sessionHeader.className = 'item-header';

  let headerContent: HTMLDivElement;
  if (isSession(doc)) {
    headerContent = renderSessionInfo(ctx, doc);
  } else {
    headerContent = document.createElement('div');
    headerContent.style.fontWeight = 'bold';
    headerContent.textContent = doc.name;
  }

  const buttonContainer = document.createElement('div');
  buttonContainer.className = 'item-actions';

  if (isSessionTemplate(doc)) {
    const startButton = document.createElement('button');
    startButton.textContent = 'Start';
    startButton.addEventListener('click', () => startSession(ctx, sessionHandle.url));
    buttonContainer.append(startButton);
  }

  const editButton = createEditButton(ctx, sessionHandle.url);
  const copyButton = createShareButton(sessionHandle.url);

  const removeButton = document.createElement('button');
  removeButton.textContent = 'Remove';
  removeButton.className = 'btn btn-danger';
  if (isSession(doc)) {
    removeButton.addEventListener('click', () => {
      mainDocHandle?.change((d) => {
        const indexToRemove = d.completedSessions.findIndex((val) => val == sessionHandle.url);
        d.completedSessions.splice(indexToRemove, 1);
      });
    });
  } else {
    removeButton.addEventListener('click', () => removeSessionTemplate(sessionHandle.url));
  }

  buttonContainer.append(editButton, copyButton, removeButton);
  sessionHeader.append(headerContent, buttonContainer);
  templateDiv.append(sessionHeader, renderExerciseDetails(ctx, doc));

  return templateDiv;
}

function renderExerciseDetails(
  ctx: RenderContext,
  session: Session | SessionTemplate
): HTMLDetailsElement {
  const exerciseDetailsList = document.createElement('details');
  exerciseDetailsList.ontoggle = () => {
    if (!exerciseDetailsList.open) {
      return;
    }
    if (exerciseDetailsList.dataset.populated == 'true') {
      return;
    }

    const exerciseDivs = session.exercises.map((exercise): HTMLDivElement => {
      return renderExerciseDisplay(ctx, exercise, session);
    });
    exerciseDetailsList.dataset.populated = 'true';
    exerciseDetailsList.append(...exerciseDivs);
  };
  const exerciseSummary = document.createElement('summary');
  exerciseSummary.innerHTML = `${Object.keys(session.exercises).length} Exercises`;
  exerciseDetailsList.append(exerciseSummary);
  return exerciseDetailsList;
}

function renderCompletedSessionList(ctx: RenderContext): HTMLDivElement {
  const completedSessionList = document.createElement('div');
  completedSessionList.id = 'content-list';

  completedSessionList.append(
    ...Object.values(ctx.sessionCache)
      .sort((a, b) => {
        return new Date(b.doc().startedAt).getTime() - new Date(a.doc().startedAt).getTime(); // Most recent first
      })
      .map((handle) => renderDocListElement(ctx, handle.doc(), handle))
  );
  return completedSessionList;
}

function promptUrlInput(text: string, placeholder: string): AutomergeUrl | null {
  const urlInput = prompt(text, placeholder);
  if (!urlInput) {
    return null;
  }

  const url = urlInput.trim();
  if (!isValidAutomergeUrl(url)) {
    alert('Please enter a valid template URL');
    return null;
  }
  return url;
}

function loadTemplateFromUrlPrompt() {
  const maybeUrl = promptUrlInput('Enter Plan URL', 'automerge:...');
  if (!maybeUrl) {
    return;
  }

  mainDocHandle!.change((d: GymLog) => {
    if (!d.sessionTemplates.includes(maybeUrl)) {
      d.sessionTemplates.push(maybeUrl);
    }
  });
}

function loadExerciseFromUrlPrompt() {
  const maybeUrl = promptUrlInput('Enter Exercise URL', 'automerge:...');
  if (!maybeUrl) {
    return;
  }

  mainDocHandle!.change((d: GymLog) => {
    if (!d.exerciseLibrary.includes(maybeUrl)) {
      d.exerciseLibrary.push(maybeUrl);
    }
  });
}

async function replaceExerciseFromUrlPrompt(
  ctx: RenderContext,
  existingUrl: AutomergeUrl,
  existinExerciseName: string
) {
  const newUrl = promptUrlInput('Enter Exercise URL', 'automerge:...');
  if (!newUrl) {
    return;
  }

  try {
    // Validate new URL is accessible
    await repo.find<ExerciseDocument>(newUrl);
  } catch {
    alert(`Exercise URL: ${newUrl} is inaccessible.`);
    return;
  }

  // Show warning and get confirmation
  const confirmed = confirm(
    `Replace "${existinExerciseName}"?\n\n` +
      `This will:\n` +
      `• Replace this exercise in ALL your workouts and templates\n` +
      `• Delete your current exercise settings and notes\n` +
      `• Use the shared exercise going forward\n\n` +
      `This cannot be undone. Continue?`
  );

  if (!confirmed) return;

  ctx.exerciseInfoCache[existingUrl].referencedBy
    .map((url) => {
      if (url in ctx.sessionCache) {
        return ctx.sessionCache[url];
      } else if (url in ctx.templateCache) {
        return ctx.templateCache[url];
      } else {
        return null;
      }
    })
    .filter((handle) => handle !== null)
    .forEach((handle) => {
      handle.change((d: Session | SessionTemplate) => {
        d.exercises.forEach((exercise) => {
          if (exercise.docUrl == existingUrl) {
            exercise.docUrl = newUrl;
          }
        });
      });
    });

  mainDocHandle!.change((d: GymLog) => {
    if (!d.exerciseLibrary.includes(newUrl)) {
      const idx = d.exerciseLibrary.findIndex((url) => url == existingUrl);
      d.exerciseLibrary[idx] = newUrl;
    }
  });
}

function copyToClipboard(
  data: string,
  successText: string,
  backupPrompt: string = 'Copy this: '
): void {
  navigator.clipboard
    .writeText(data)
    .then(() => {
      alert(successText);
    })
    .catch((_err: unknown) => {
      prompt(backupPrompt, data);
    });
}

function formatExerciseSet(set: ExerciseSet): string {
  const parts: string[] = [];

  if (set.weight_kg && set.weightDisplayUnit) {
    const displayWeight = convertKgToDisplayUnit(set.weight_kg, set.weightDisplayUnit);
    parts.push(`${displayWeight.toFixed(1)}${set.weightDisplayUnit}`);
  }

  if (set.reps) {
    parts.push(`${set.reps} reps`);
  }

  if (set.duration_seconds) {
    parts.push(formatDuration(set.duration_seconds, set.durationDisplayUnit));
  }

  return parts.join(' × ');
}

function formatDuration(totalSeconds: number, preferredUnit?: string): string {
  if (preferredUnit && ['s', 'm', 'h'].includes(preferredUnit)) {
    const displayDuration = convertSecondsToDisplayUnit(totalSeconds, preferredUnit);

    // For fractional values, show with unit
    if (displayDuration < 1) {
      return `${displayDuration.toFixed(1)}${preferredUnit}`;
    }
  }

  const date = new Date(totalSeconds * 1000);

  if (totalSeconds >= 3600) {
    return date.toISOString().slice(11, 19); // HH:MM:SS
  } else {
    return date.toISOString().slice(14, 19); // MM:SS
  }
}

// Common session rendering utilities
function generateParticipantOptions(
  sessionDoc: Session,
  currentUserId: string
): HTMLOptionElement[] {
  return Object.entries(sessionDoc.participants)
    .filter(([_, info]) => isActive(info))
    .map(([userId, info]): HTMLOptionElement => {
      const option = document.createElement('option');
      option.value = userId;
      option.textContent = info.displayName;
      if (userId === currentUserId) {
        option.selected = true;
      }
      return option;
    });
}

async function performMigrations(mainDocHandle: DocHandle<GymLog>, repo: Repo): Promise<void> {
  const gymLog = mainDocHandle.doc();
  const currentVersion = gymLog.schemaVersion || 1; // Default to v1 for existing docs

  if (currentVersion === CURRENT_SCHEMA_VERSION) {
    return;
  }

  if (currentVersion > CURRENT_SCHEMA_VERSION) {
    alert('Document schema is newer than app version - this might cause issues');
    return;
  }

  for (let version = currentVersion + 1; version <= CURRENT_SCHEMA_VERSION; version++) {
    if (!(version in migrationFunctionsByVersion)) {
      throw new Error(`Missing migration function to schema version ${version}`);
    }

    await migrationFunctionsByVersion[version](mainDocHandle, repo);
    console.log(`Migrated to version ${version}`);
  }

  console.log('Migration completed successfully');
}

type Migration = (mainDocHandle: DocHandle<any>, repo: Repo) => Promise<void>;

const migrationFunctionsByVersion: Record<number, Migration> = {
  2: migrateV1ToV2,
  3: migrateV2ToV3,
};

function isObject(value: any): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function updateObject<T extends Record<string, any>>(original: T, updated: T): void {
  const mutableOriginalRef = original as Record<string, any>;

  // Remove keys that don't exist in new data
  for (const key in original) {
    if (!(key in updated)) {
      delete mutableOriginalRef[key];
    }
  }

  // Add/update keys from new data
  Object.entries(updated).forEach(([key, value]) => {
    if (value === undefined) {
      return;
    }

    if (!(key in original)) {
      // New key - direct assignment
      mutableOriginalRef[key] = JSON.parse(JSON.stringify(value));
    } else if (isObject(value) && isObject(original[key])) {
      // Recursive update for nested objects
      updateObject(original[key], value);
    } else if (original[key] !== value) {
      // Value changed
      mutableOriginalRef[key] = JSON.parse(JSON.stringify(value));
    }
    // If values are identical, do nothing
  });
}

// V1 -> V2
interface SessionV1 {
  name: string;
  participants: Record<string, ParticipantInfo>; // userId -> info
  exercises: Exercise[];
  startedAt: string;
  createdBy: string; // userid
  completedAt?: string;
  template: AutomergeUrl | null;
}

function sessionV1ToCurrent(session: SessionV1): Session {
  return {
    participants: session.participants,
    exercises: session.exercises,
    startedAt: session.startedAt,
    createdBy: session.createdBy,
    lastEditedAt: session.startedAt,
    lastEditedBy: session.createdBy,
    completedAt: session.completedAt,
    template: session.template,
  };
}

function sessionV1ToSessionTemplate(session: SessionV1): SessionTemplate {
  return {
    name: session.name,
    exercises: session.exercises,
    createdAt: session.startedAt,
    createdBy: session.createdBy,
    lastEditedAt: session.startedAt,
    lastEditedBy: session.createdBy,
  };
}

async function migrateV1ToV2(handle: DocHandle<GymLog>, repo: Repo) {
  const gymLog = handle.doc();

  await Promise.all([
    ...gymLog.completedSessions.map(async (sessionUrl) => {
      const sessionHandle = await repo.find<SessionV1>(sessionUrl);
      sessionHandle.change((d: any) => {
        updateObject(d, sessionV1ToCurrent(d as SessionV1));
      });
    }),

    ...gymLog.sessionTemplates.map(async (sessionUrl) => {
      const sessionHandle = await repo.find<SessionV1>(sessionUrl);
      sessionHandle.change((d: any) => {
        updateObject(d, sessionV1ToSessionTemplate(d as SessionV1));
      });
    }),
  ]);

  handle.change((d: GymLog) => {
    d.schemaVersion = 2;
  });
}

// V2 -> V3

interface GymLogV2 {
  schemaVersion: number;
  userId: string;
  displayName: string;
  currentSessionUrl: AutomergeUrl | null;
  completedSessions: AutomergeUrl[];
  createdAt: string;
  sessionTemplates: AutomergeUrl[];
}

interface ExerciseV2 {
  name: string;
  sets: ExerciseSet[];
  notes?: string;
}

function gymlogV2ToV3(gymLog: GymLogV2, exerciseLibrary: AutomergeUrl[]): GymLog {
  return {
    schemaVersion: 3,
    userId: gymLog.userId,
    displayName: gymLog.displayName,
    activeSessionUrl: gymLog.currentSessionUrl,
    completedSessions: gymLog.completedSessions,
    createdAt: gymLog.createdAt,
    sessionTemplates: gymLog.sessionTemplates,
    exerciseLibrary: exerciseLibrary,
    editingDocUrl: null,
  };
}

function exerciseV2ToV3(exercise: ExerciseV2, exerciseDoc: AutomergeUrl): Exercise {
  return {
    sets: [...exercise.sets],
    notes: exercise.notes || '',
    docUrl: exerciseDoc,
  };
}

async function migrateV2ToV3(handle: DocHandle<GymLogV2>, repo: Repo) {
  const gymLog = handle.doc();

  let currentSession: Session | null = null;
  if (gymLog.currentSessionUrl) {
    const currentSessionHandle = await repo.find<Session>(gymLog.currentSessionUrl);
    currentSession = currentSessionHandle.doc();
  }

  const allUrls = [
    ...gymLog.completedSessions,
    ...gymLog.sessionTemplates,
    ...(gymLog.currentSessionUrl ? [gymLog.currentSessionUrl] : []),
  ];

  const now = new Date().toISOString();
  const exerciseDocsByName: Record<string, DocHandle<ExerciseDocument>> = {};

  await Promise.all(
    allUrls.map(async (sessionUrl) => {
      try {
        const sessionHandle = await repo.find<Session | SessionTemplate>(sessionUrl);
        sessionHandle.change((session: Session | SessionTemplate) => {
          session.exercises.forEach((exercise: any) => {
            if (!(exercise.name in exerciseDocsByName)) {
              exerciseDocsByName[exercise.name] = repo.create<ExerciseDocument>({
                name: exercise.name,
                createdAt: now,
                lastEditedAt: now,
                createdBy: gymLog.userId,
                lastEditedBy: gymLog.userId,
                notes: '',
                tags: [],
              });
            }
            updateObject(exercise, exerciseV2ToV3(exercise, exerciseDocsByName[exercise.name].url));
          });
        });
      } catch (error) {
        console.warn('Failed to load session:', sessionUrl, error);
      }
    })
  );

  handle.change((d: any) => {
    updateObject(
      d,
      gymlogV2ToV3(
        d,
        Object.values(exerciseDocsByName).map((handle) => handle.url)
      )
    );
  });
}
