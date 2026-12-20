const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Run the real application functions without bootstrapping its DOM or cloud connection.
const html = fs.readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
const source = html.slice(html.indexOf('  <script>') + '  <script>'.length, html.indexOf('    window.addEventListener("beforeunload"'));
function app() {
  const storage = new Map();
  const env = vm.createContext({
    console, setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: () => 0, scrollTo() {},
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    document: { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null }, window: {}
  });
  env.window = env;
  vm.runInContext(source, env);
  const api = vm.runInContext(`({
    nextCalendarDate, defaultTaskDate, getTodayTaskPreviewCounts,
    createRetryRound, startAutoPlay, stopAutoPlay, updateLibrarySettings,
    sessionMetrics, listPage, listView, matchWord, accuracyText,
    makeWord, buildTodayTask, planCombinedTask, getStudyLibraries, getDictationLibrary, submitTodayResult,
    getTaskCategoryCounts, saveCombinedResult, saveData, loadData, getNextDayNumber,
    getSupplementReviewWords, getDueDelayedReviewWords, renderStudyPlanSection,
    renderMarkWrongPanel, renderPlayerPanel, renderAnswerRevealHtml, exportDictationPaperXlsx, startDictation,
    getWrongWordsForRecord, getCombinedWrongWordsForSummary, exportWrongWordsJpg, exportCombinedWrongWordsJpg,
    createDailyRecord, renderCombinedTodayView, exportRecordWrongWordsJpg, exportWrongWordDetailsJpg,
    updateWordStatsFromRecord, recalculateLibraryState, migrateWrongReviewRule,
    setSummary: value => { todaySummary = value; },
    stubStudyPlan: () => { renderStudyPlanSection = () => ''; bindStudyPlanEvents = () => {}; },
    stubExcel: (excel, download) => { requireExcelJs = () => excel; downloadWorkbook = download; },
    handleStudyPlanChange, refreshCombinedTask, getChangedCombinedLibraries, batchUpdateWrongPool,
    stubNav: () => { renderNav = () => {}; renderWrongBook = () => {}; },
    switchLibrary, createLibrary, deleteLibrary, replaceLocalDictationDataFromCloud, undoLatestDailyRecord,
    getCombinedPreview, combinedOverflowMessage, getWrongBookLibraries, parseWrongBookKey, manualUpdateWrongPool,
    setWrongBookScope: value => { wrongBookScope = value; },
    stubCloudDelete: calls => { window.cloudSync = { deleteSessionAndSync: async (libraryId, id) => { calls.push([libraryId, id]); } }; },
    setData: value => { data = value; }, getData: () => data,
    stubRender: () => { renderTodayView = () => {}; },
    stubAppRender: () => { renderApp = () => {}; },
    confirm: value => { requestAppConfirmation = async () => value; },
    queuedMessages: () => appMessageQueue
  })`, env);
  function library(id, texts, day = 1, settings = {}) {
    return {
      libraryId: id, libraryName: id, settings: { dailyTargetWords: 20, dailyReviewWords: 35,
        reviewDelayDays: 15, correctTimesToExitWrongPool: 1, autoFillReviewWords: true, ...settings },
      words: texts.map((text, i) => api.makeWord(text, id + '释义' + i, i)),
      dailyRecords: day > 1 ? [{ dayNumber: day - 1, taskWordIds: [], wrongWordIds: [] }] : [],
      currentDraftTask: null, reviewRuleVersion: 'wrong-only-review-v2', wrongClassificationVersion: 'review-failure-stubborn-v2'
    };
  }
  function setup(libs) {
    api.setData({ version: '1.0.0', libraries: libs, activeLibraryId: libs[0].libraryId, studyLibraryIds: libs.map(lib => lib.libraryId) });
    return libs;
  }
  return { api, env, storage, library, setup };
}
const plain = value => JSON.parse(JSON.stringify(value));

test('record date advances one local calendar day on each click across leap day and year boundaries', () => {
  const { api } = app();
  const leap = api.nextCalendarDate('2028-02-28');
  assert.equal(leap, '2028-02-29');
  assert.equal(api.nextCalendarDate(leap), '2028-03-01');
  assert.equal(api.nextCalendarDate('2026-12-31'), '2027-01-01');
});

test('a completed session today defaults to tomorrow for participating selections, without moving drafts', () => {
  const { api, env, library, setup } = app();
  vm.runInContext('todayDate = () => "2026-12-31"', env);
  const [a,b] = setup([library('A',['a','apple']), library('B',['b'])]);
  const draft = api.buildTodayTask(a);
  assert.equal(api.defaultTaskDate([a,b]), '2026-12-31');
  b.dailyRecords.push({date:'2026-12-31', dayNumber:1, taskWordIds:['b'],source:'normal'});
  assert.equal(api.defaultTaskDate([a,b]), '2027-01-01');
  assert.equal(api.defaultTaskDate([a]), '2026-12-31');
  assert.equal(api.getCombinedPreview([a,b]).date,'2027-01-01');
  assert.equal(draft.date,'2026-12-31');
  vm.runInContext('todayDate = () => "2027-01-01"', env);
  assert.equal(api.defaultTaskDate([a,b]), '2027-01-01');
  assert.equal(api.buildTodayTask(a).date,'2026-12-31');
});

test('tomorrow’s plan shows the playable total beside the categories and explains duplicates', () => {
  const { api, env, library, setup } = app();
  vm.runInContext('todayDate = () => "2026-12-20"', env);
  const words = Array.from({length:31}, (_, i) => 'word' + i);
  const [a,b] = setup([library('A', words.slice(0,19)), library('B', words.slice(17))]);
  a.dailyRecords.push({date:'2026-12-20', dayNumber:1, taskWordIds:['previous'], source:'normal'});
  const root = {};
  const start = {};
  env.document.getElementById = id => id === 'app' ? root : id === 'startDictationBtn' ? start : null;
  api.renderCombinedTodayView();
  assert.equal(start.onclick, api.startDictation);
  assert.match(root.innerHTML, /<th>到期<\/th><th>补练<\/th><th>小计<\/th>/);
  assert.match(root.innerHTML, /<td><b>19<\/b><\/td>[\s\S]*?<td><b>14<\/b><\/td>/);
  assert.match(root.innerHTML, /2026-12-21/);
  assert.match(root.innerHTML, /已合并 2 个重复项/);
  assert.match(root.innerHTML, /合计 <strong>31<\/strong> 词[\s\S]*?新词 <b>31<\/b>/);
  b.settings.dailyTargetWords = 0;
  api.renderCombinedTodayView();
  assert.match(root.innerHTML, /合计 <strong>19<\/strong> 词/);
  assert.doesNotMatch(root.innerHTML, /个重复项/);
});

test('plan editor keeps per-library settings together and only offers combined order for multiple libraries', () => {
  const { api, library, setup } = app();
  const [a] = setup([library('A',['a']), library('B',['b'])]);
  api.getData().studyLibraryIds = ['A'];
  const html = api.renderStudyPlanSection(a, 'intro');
  assert.match(html, /<label hidden>播放顺序/);
  assert.match(html, /data-plan-setting="dailyTargetWords"[^>]+value="20"/);
  assert.match(html, /class="plan-advanced" hidden/);
  assert.equal((html.match(/data-plan-setting="reviewDelayDays"/g) || []).length, 1);
  assert.match(html, /data-plan-setting="autoFillReviewWords" checked disabled/);
  api.getData().studyLibraryIds.push('B');
  const both = api.renderStudyPlanSection(a, 'intro');
  assert.doesNotMatch(both, /<label hidden>播放顺序/);
  assert.equal((both.match(/data-plan-setting="reviewDelayDays"/g) || []).length, 2);
});

test('preview and start use the selected date for formal reviews in single and combined sessions', () => {
  const { api, env, library, setup } = app();
  vm.runInContext('todayDate = () => "2026-01-16"', env);
  const [a,b] = setup([library('A',['w'],1,{autoFillReviewWords:false}),library('B',['b'])]);
  a.dailyRecords = reviewHistory().slice(0,2);
  api.recalculateLibraryState(a,{silent:true});
  assert.equal(api.getTodayTaskPreviewCounts(a).total,0);
  assert.equal(api.getTodayTaskPreviewCounts(a,'2026-01-17').review,1);
  assert.equal(api.getCombinedPreview([a,b],'2026-01-16').entries.length,1);
  assert.equal(api.getCombinedPreview([a,b],'2026-01-17').entries.length,2);
  api.getData().studyLibraryIds=['A'];
  env.document.getElementById = id => id === 'taskDateInput' ? {value:'2026-01-17'} : null;
  api.stubRender();
  api.startDictation();
  assert.equal(a.currentDraftTask.date,'2026-01-17');
  assert.deepEqual(plain(a.currentDraftTask.sourceMap.w),['review']);
});

test('extra practice only repeats missed words and never touches the original task or storage', () => {
  const {api, library, setup, storage} = app();
  const [lib] = setup([library('A',['apple','pear'])]);
  const task = api.buildTodayTask(lib);
  const record = api.createDailyRecord(lib,task,['apple','pear']);
  const before = JSON.stringify([api.getData(),[...storage]]);
  const round = api.createRetryRound(api.getWrongWordsForRecord(lib,record));
  assert.equal(round.current.entryText, 'apple');
  round.grade(true);
  round.grade(false);
  assert.equal(round.current, undefined);
  const next = api.createRetryRound(round.missed);
  assert.equal(next.total, 1);
  assert.equal(next.current.dictationNo, 2);
  next.grade(true);
  assert.equal(next.missed.length, 0);
  assert.equal(JSON.stringify([api.getData(),[...storage]]),before);
});

function playbackFixture() {
  const {api,env,library,setup} = app();
  const [lib] = setup([library('A',['a very long phrase','pear'])]);
  const draft = api.buildTodayTask(lib);
  const timers = new Set(), speech = [], screens = [];
  env.setTimeout = (fn,delay) => {
    const handle = {fn,delay};
    timers.add(handle);
    return handle;
  };
  env.clearTimeout = timer => timers.delete(timer);
  env.speechSynthesis = {cancel(){}, getVoices:()=>[], speak:u=>speech.push(u)};
  env.SpeechSynthesisUtterance = class {constructor(text){this.text=text;}};
  env.showMode = mode => screens.push(mode);
  vm.runInContext('renderTodayView = showMode',env);
  const tick = delay => {
    assert.equal(timers.size,1);
    const [timer] = timers;
    assert.equal(timer.delay,delay);
    timers.delete(timer);
    timer.fn();
  };
  return {api,lib,draft,timers,speech,screens,tick};
}

test('autoplay waits until speech ends before repeats, writing time and the final transition', () => {
  const {api,draft,timers,speech,screens,tick} = playbackFixture();
  api.startAutoPlay(12,2);
  assert.equal(speech.length,1);
  assert.equal([...timers][0].delay,60000);
  speech[0].onend();
  tick(1800);
  assert.equal(speech[1].text,'a very long phrase');
  speech[1].onend();
  assert.equal(draft.currentIndex,0);
  tick(12000);
  assert.equal(draft.currentIndex,1);
  assert.equal(speech[2].text,'pear');
  speech[2].onend();
  tick(1800);
  speech[3].onend();
  assert.deepEqual(screens,['player']);
  tick(12000);
  assert.deepEqual(screens,['player','mark']);
  assert.equal(timers.size,0);
});

test('late speech events, pause and timeout cannot advance the task', () => {
  const {api,lib,draft,timers,speech,screens,tick} = playbackFixture();
  api.startAutoPlay(60,10);
  assert.equal(lib.settings.autoPlayRepeatTimes,10);
  api.stopAutoPlay();
  speech[0].onend();
  speech[0].onerror();
  assert.equal(timers.size,0);
  assert.equal(api.queuedMessages().length,0);
  api.startAutoPlay(1,1);
  tick(60000);
  speech[1].onend();
  assert.equal(api.queuedMessages().length,1);
  assert.equal(draft.currentIndex,0);
  assert.equal(timers.size,0);
  assert.deepEqual(screens,[]);
});

test('pause during the final writing interval removes the pending marking transition', () => {
  const {api,draft,timers,speech,tick,screens} = playbackFixture();
  api.startAutoPlay(3,1);
  speech[0].onend();
  tick(3000);
  speech[1].onend();
  const [last] = timers;
  api.stopAutoPlay();
  last.fn();
  assert.equal(timers.size,0);
  assert.deepEqual(screens,['player']);
  assert.equal(draft.currentIndex,1);
});

test('failed playback settings save preserves previous settings and never queues a settings upload', () => {
  const {api,env,setup,library} = app();
  const [lib] = setup([library('A',['pear'],1,{speechRate:0.8})]);
  const uploads = [];
  env.cloudSync = {requestAutoUploadLocalData: reason => uploads.push(reason)};
  env.localStorage.setItem = () => {throw new Error('quota');};
  env.console = {error(){}};
  assert.equal(api.updateLibrarySettings({speechRate:1.4}),false);
  assert.equal(lib.settings.speechRate,0.8);
  assert.deepEqual(uploads,[]);
});

test('search matches English, meaning or original number independently of sort order', () => {
  const { api } = app();
  const word = {word:'Turn Left', meaning:'向左转', index:0, originalNo:77};
  assert.ok(api.matchWord(word, 'turn le'));
  assert.ok(api.matchWord(word, '左转'));
  assert.ok(api.matchWord(word, '77'));
  assert.equal(api.matchWord(word, '1'), false);
});

test('pagination clamps after filtering and keeps transient views separate by library', () => {
  const { api } = app();
  const items = Array.from({length:101}, (_,i)=>i);
  const state = api.listView('library','A');
  state.page = 3;
  assert.deepEqual(plain(api.listPage(items,state).rows),[100]);
  assert.equal(api.listView('library','A').page,3);
  assert.equal(api.listPage(items.slice(0,100),state).rows.length,50);
  assert.equal(state.page,2);
  assert.equal(api.listView('library','B').page,1);
  assert.equal(api.listPage([],state).pager,'');
});

test('session metrics separate formal reviews from supplements, pending words and ambiguous history', () => {
  const { api } = app();
  const metrics = api.sessionMetrics({
    taskWordIds:['a','a','b','c','d','e','f'], wrongWordIds:['b','b','c','d','e'],
    delayedReviewWordIds:['a','b','c','d','e'], pendingWrongWordIds:['d'],
    supplementReviewWordIds:['c'], newWordIds:['f'], sourceMap:{a:['review'],b:['review']}
  });
  assert.deepEqual(plain(metrics), {total:6, wrong:4, fresh:1, freshWrong:0, pending:1, pendingWrong:1,
    formal:2, formalWrong:1, supplement:1, unknownReview:1});
  assert.equal(api.accuracyText(metrics.formal,metrics.formalWrong),'50%');
  assert.equal(api.accuracyText(0,0),'—');
});

test('three libraries: deduplicate English, namespace identical IDs, retain library meanings and independent Days', () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['Apple', 'pear'], 65), library('B', ['apple', 'orange'], 12), library('C', ['grape'], 3)]);
  libs[1].words[1].id = libs[0].words[1].id; // Same ID, different words, separate libraries.
  const before = JSON.stringify(libs);
  const task = api.planCombinedTask(libs);
  assert.equal(JSON.stringify(libs), before, 'preview must not mutate libraries or drafts');
  assert.equal(task.entries.length, 4);
  assert.deepEqual(plain(task.parts.map(part => part.task.dayNumber)), [65, 12, 3]);
  const apple = task.entries.find(entry => entry.word === 'Apple');
  assert.equal(apple.references.length, 2);
  api.getData().combinedDraftTask = task;
  const display = api.getDictationLibrary();
  // 释义只放纯释义，不再拼接词库名；来源词库单独放在 libraryNames 里。
  assert.equal(display.words[0].meaning, 'A释义0；B释义0');
  assert.deepEqual(plain(display.words[0].libraryNames), ['A', 'B']);
  const summaries = api.saveCombinedResult(task, [apple.id]);
  assert.equal(summaries.length, 3);
  const saved = api.getData().libraries;
  assert.deepEqual(plain(saved.map(lib => api.getNextDayNumber(lib))), [66, 13, 4]);
  assert.equal(saved[0].words[0].wrongCount, 1);
  assert.equal(saved[1].words[0].wrongCount, 1);
  assert.equal(saved[2].words[0].wrongCount, 0);
  assert.equal(saved[1].dailyRecords.at(-1).wrongWordIds[0], 'apple');
  assert.ok(saved.every(lib => lib.dailyRecords.at(-1).taskWordIds.every(id => !id.startsWith('combined_'))));
  assert.throws(() => api.saveCombinedResult(task, []), /已提交或失效/);
});

test('shared English keeps each library category and wrong-pool exit / 15-Day schedule', () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['shared'], 65), library('B', ['SHARED'], 12)]);
  Object.assign(libs[0].words[0], { firstLearnDay: 1, wrongCount: 2, isPendingWrong: true });
  Object.assign(libs[1].words[0], { firstLearnDay: 1, wrongCount: 1, wrongReviewDueDay: 12, delayedReviewCompleted: false });
  const task = api.planCombinedTask(libs);
  assert.equal(task.taskWordIds.length, 1);
  assert.deepEqual(plain(api.getTaskCategoryCounts(task)), { total: 1, wrong: 1, review: 0, new: 0 });
  api.getData().combinedDraftTask = task;
  api.saveCombinedResult(task, []);
  const a = api.getData().libraries[0];
  assert.equal(a.words[0].isPendingWrong, false);
  assert.equal(a.words[0].wrongReviewDueDay, 80);
  const b = api.getData().libraries[1];
  assert.equal(b.dailyRecords.at(-1).delayedReviewWordIds[0], 'shared');
  assert.equal(b.words[0].wrongCount, 1);
});

test('7-Day supplement cooldown is independent from formal 15-Day due dates', () => {
  const { api, library, setup } = app();
  const [lib] = setup([library('A', ['eligible', 'recent', 'due'], 65)]);
  lib.words.forEach(word => Object.assign(word, { firstLearnDay: 1, wrongCount: 1, wrongReviewDueDay: 80 }));
  lib.words[2].wrongReviewDueDay = 65;
  lib.dailyRecords.push({ dayNumber: 58, delayedReviewWordIds: ['eligible'] }, { dayNumber: 59, supplementReviewWordIds: ['recent'] });
  assert.equal(api.getSupplementReviewWords(65, lib, ['due']).length, 1);
  assert.equal(api.getDueDelayedReviewWords(65, lib).length, 1);
});

test('more than 60 unique words blocks start, without truncating plans or changing progress', () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', Array.from({ length: 40 }, (_, i) => 'a' + i), 1, { dailyTargetWords: 40 }),
    library('B', Array.from({ length: 30 }, (_, i) => 'b' + i), 1, { dailyTargetWords: 30 })]);
  assert.equal(api.planCombinedTask(libs).taskWordIds.length, 70);
  api.stubRender();
  api.startDictation();
  assert.match(api.queuedMessages().at(-1), /超过整场 60/);
  assert.equal(api.getData().combinedDraftTask, undefined);
  assert.ok(libs.every(lib => lib.dailyRecords.length === 0 && !lib.currentDraftTask));
});

test('exactly 60 accepted; deduplicated total determines the limit', () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', Array.from({ length: 40 }, (_, i) => 'w' + i), 1, { dailyTargetWords: 40 }),
    library('B', Array.from({ length: 30 }, (_, i) => 'w' + (i + 30)), 1, { dailyTargetWords: 30 })]);
  assert.equal(api.planCombinedTask(libs).taskWordIds.length, 60);
  api.stubRender();
  api.startDictation();
  assert.equal(api.getData().combinedDraftTask.taskWordIds.length, 60);
});

test('empty and unselected libraries do not advance or lose their drafts', () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['a']), library('B', [], 9), library('C', ['c'], 4)]);
  libs[2].currentDraftTask = api.buildTodayTask(libs[2], false);
  const cBefore = JSON.stringify(libs[2]);
  const task = api.planCombinedTask(libs.slice(0, 2));
  api.getData().combinedDraftTask = task;
  api.saveCombinedResult(task, []);
  assert.equal(api.getData().libraries[1].dailyRecords.length, 1);
  assert.equal(api.getNextDayNumber(api.getData().libraries[1]), 9);
  assert.equal(JSON.stringify(api.getData().libraries[2]), cBefore);
});

test('reload restores ordering, playback index, checked mistakes and mark mode', () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['a', 'b']), library('B', ['c'])]);
  // Normalize existing libraries before taking snapshots, like the application bootstrap.
  api.saveData(); api.loadData();
  const task = api.planCombinedTask(api.getData().libraries);
  Object.assign(task, { currentIndex: 2, mode: 'mark', checkedWrongWordIds: [task.entries[0].id] });
  api.getData().combinedDraftTask = task;
  api.saveData(); api.setData(null); api.loadData();
  const restored = api.getData().combinedDraftTask;
  assert.equal(restored.currentIndex, 2);
  assert.equal(restored.mode, 'mark');
  assert.deepEqual(plain(restored.taskWordIds), plain(task.taskWordIds));
  assert.match(api.renderMarkWrongPanel(api.getDictationLibrary(), restored), /data-wrong-check value="combined_0" checked/);
  api.saveCombinedResult(restored, restored.checkedWrongWordIds);
  assert.equal(api.getData().libraries[0].words[0].wrongCount, 1);
});

test('wrong-pool or wrong-count edits after generation no longer block combined submission', () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['a', 'x']), library('B', ['b'])]);
  libs[0].settings.dailyTargetWords = 1;
  const task = api.planCombinedTask(libs);
  api.getData().combinedDraftTask = task;
  libs[1].words[0].wrongCount = 1;
  Object.assign(libs[0].words[1], { firstLearnDay: 1, wrongCount: 1, isPendingWrong: true });
  const summaries = api.saveCombinedResult(task, []);
  assert.equal(summaries.length, 2);
  assert.equal(api.getData().combinedDraftTask, null);
  assert.equal(api.getData().libraries[0].dailyRecords.length, 1);
});

test('advanced Day or deleted word rejects whole submission, without partially saving other library', () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['a']), library('B', ['b', 'c'])]);
  const task = api.planCombinedTask(libs);
  api.getData().combinedDraftTask = task;
  libs[1].dailyRecords.push({ dayNumber: 1, taskWordIds: [], wrongWordIds: [] });
  assert.throws(() => api.saveCombinedResult(task, []), error => error.combinedStale && /“B”的 Day 已经变了/.test(error.message));
  assert.equal(api.getData().libraries[0].dailyRecords.length, 0);
  assert.equal(api.getData().combinedDraftTask, task);
  libs[1].dailyRecords = [];
  libs[1].words.pop();
  assert.throws(() => api.saveCombinedResult(task, []), /单词被删除/);
  assert.equal(api.getData().libraries[0].dailyRecords.length, 0);
});

test('storage failure preserves all library progress and combined draft for retry', () => {
  const { api, env, library, setup } = app();
  const libs = setup([library('A', ['a']), library('B', ['b'])]);
  const task = api.planCombinedTask(libs);
  api.getData().combinedDraftTask = task;
  const before = JSON.stringify(api.getData());
  env.localStorage.setItem = () => { throw new Error('quota'); };
  env.console = { error() {} };
  assert.throws(() => api.saveCombinedResult(task, []), /保存失败/);
  assert.equal(JSON.stringify(api.getData()), before);
});

test('single save failure preserves draft, marks and progress; retry uploads once', () => {
  const { api, env, library, setup } = app();
  const [lib] = setup([library('A', ['a','b'])]);
  const draft = api.buildTodayTask(lib);
  draft.checkedWrongWordIds = ['b'];
  env.document.querySelectorAll = () => [{ value: 'b' }];
  let uploads = 0;
  env.cloudSync = { autoUploadAfterDictation: () => uploads++ };
  api.stubRender();
  const before = JSON.stringify(api.getData());
  const write = env.localStorage.setItem;
  env.localStorage.setItem = () => { throw new Error('quota'); };
  env.console = { error() {} };
  api.submitTodayResult();
  assert.equal(JSON.stringify(api.getData()), before);
  assert.equal(uploads, 0);
  env.localStorage.setItem = write;
  api.submitTodayResult();
  api.submitTodayResult();
  assert.equal(uploads, 1);
  assert.equal(api.getData().libraries[0].dailyRecords.length, 1);
  assert.equal(api.getData().libraries[0].words[1].wrongCount, 1);
});

test('no empty draft or empty result, including an old empty draft', () => {
  const { api, library, setup } = app();
  const [lib] = setup([library('A',['x'],1,{pauseNewWords:true})]);
  api.stubRender();
  const empty = api.buildTodayTask(lib);
  api.startDictation();
  assert.equal(lib.currentDraftTask,null);
  lib.currentDraftTask = empty;
  api.submitTodayResult();
  assert.equal(lib.dailyRecords.length,0);
  lib.settings.pauseNewWords = false;
  api.startDictation();
  assert.deepEqual(plain(lib.currentDraftTask.taskWordIds),['x']);
});

test('single-library tasks still use original IDs and independent settings', () => {
  const { api, library, setup } = app();
  const [lib] = setup([library('A', ['a', 'b'], 6, { dailyTargetWords: 1 })]);
  const task = api.buildTodayTask(lib);
  assert.equal(lib.currentDraftTask, task);
  assert.deepEqual(plain(task.taskWordIds), ['a']);
  assert.equal(task.dayNumber, 6);
  assert.equal(api.buildTodayTask(lib), task);
  assert.match(api.renderStudyPlanSection(lib, 'intro'), /data-study-select="A" checked/);
});

test('per-library form saves independent quantities and canceling a change preserves the draft', async () => {
  const { api, env, library, setup } = app();
  const libs = setup([library('A', ['a', 'b']), library('B', ['c', 'd'])]);
  const roots = libs.map((lib, i) => ({ dataset: { studyLibrary: lib.libraryId }, querySelectorAll: () => [
    { dataset: { planSetting: 'dailyTargetWords' }, type: 'number', value: i ? '2' : '1' },
    { dataset: { planSetting: 'dailyReviewWords' }, type: 'number', value: i ? '8' : '5' }
  ] }));
  const section = {
    querySelectorAll: selector => selector === '[data-study-select]:checked'
      ? libs.map(lib => ({ dataset: { studySelect: lib.libraryId } })) : roots,
    querySelector: () => ({ value: 'random' })
  };
  env.document.querySelector = () => section;
  api.stubAppRender();
  await api.handleStudyPlanChange('intro');
  assert.equal(libs[0].settings.dailyTargetWords, 1);
  assert.equal(libs[1].settings.dailyTargetWords, 2);
  assert.equal(libs[0].settings.dailyReviewWords, 5);
  assert.equal(libs[1].settings.dailyReviewWords, 8);
  const task = api.planCombinedTask(libs);
  assert.equal(task.parts[0].task.newWordIds.length, 1);
  assert.equal(task.parts[1].task.newWordIds.length, 2);
  api.getData().combinedDraftTask = task;
  api.confirm(false);
  await api.handleStudyPlanChange('mark');
  assert.equal(api.getData().combinedDraftTask, task);
});

test('global random order is persistent and does not change membership or source attribution', () => {
  const { api, env, library, setup } = app();
  const libs = setup([library('A', ['a', 'b']), library('B', ['c'])]);
  api.getData().studyPlayOrder = 'random';
  vm.runInContext('Math.random = () => 0', env);
  const task = api.planCombinedTask(libs);
  assert.deepEqual(plain(task.taskWordIds), ['combined_1', 'combined_2', 'combined_0']);
  assert.equal(task.entries[0].references[0].libraryId, 'A');
  api.getData().combinedDraftTask = task;
  api.saveData(); api.loadData();
  assert.deepEqual(plain(api.getData().combinedDraftTask.taskWordIds), plain(task.taskWordIds));
});

// 最小化的 ExcelJS 替身：只记录单元格的值，用来检查导出的打印纸内容。
function fakeExcel() {
  const sheets = [];
  class Workbook {
    addWorksheet() {
      const cells = new Map();
      const cell = (row, col) => {
        const key = typeof row === 'string' ? row : row + ',' + col;
        if (!cells.has(key)) cells.set(key, {});
        return cells.get(key);
      };
      const sheet = { cells, getCell: cell, getRow: () => ({ eachCell() {} }), mergeCells() {} };
      sheets.push(sheet);
      return sheet;
    }
  }
  return { ExcelJS: { Workbook }, sheets };
}

test('combined display splits pure meaning from library tags and deduplicates identical meanings', () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['same', 'diff']), library('B', ['SAME', 'Diff'])]);
  libs[1].words[0].meaning = libs[0].words[0].meaning; // 两个词库释义相同
  libs[0].words[1].meaning = '';                     // 一个词库没有释义
  const task = api.planCombinedTask(libs);
  api.getData().combinedDraftTask = task;
  const words = api.getDictationLibrary().words;
  const same = words.find(word => word.word === 'same');
  assert.equal(same.meaning, 'A释义0');
  assert.deepEqual(plain(same.libraryNames), ['A', 'B']);
  const diff = words.find(word => word.word === 'diff');
  assert.equal(diff.meaning, 'B释义1');
  assert.ok(words.every(word => !word.meaning.includes('：')));
});

test('combined sequence numbers follow play order on mark panel, player and printed paper', async () => {
  const { api, env, library, setup } = app();
  const libs = setup([library('A', ['a', 'b']), library('B', ['c'])]);
  api.getData().studyPlayOrder = 'random';
  vm.runInContext('Math.random = () => 0', env);
  const task = api.planCombinedTask(libs);
  assert.deepEqual(plain(task.taskWordIds), ['combined_1', 'combined_2', 'combined_0']);
  api.getData().combinedDraftTask = task;
  const lib = api.getDictationLibrary();
  const byId = id => lib.words.find(word => word.id === id);
  assert.deepEqual(plain(task.taskWordIds.map(id => byId(id).originalNo)), [1, 2, 3]);

  const mark = api.renderMarkWrongPanel(lib, task);
  assert.doesNotMatch(mark, /所属词库/);
  const rows = mark.split('<tr>').slice(2);
  assert.deepEqual(rows.map(row => row.match(/<td>(\d+)<\/td>/)[1]), ['1', '2', '3']);
  assert.match(rows[0], /<td>A释义1<span class="tag library-tag">A<\/span><\/td>/);
  assert.match(rows[1], /<td>B释义0<span class="tag library-tag">B<\/span><\/td>/);

  lib.settings.showAnswerMeaning = true;
  const reveal = api.renderAnswerRevealHtml(byId('combined_2'), lib);
  assert.match(reveal, /中文释义：<\/span>B释义0<span class="tag library-tag">B<\/span>/);
  const player = api.renderPlayerPanel(lib, task);
  assert.match(player, /第 1 \/ 3 个/);
  assert.doesNotMatch(player, /所属词库：/);

  const { ExcelJS, sheets } = fakeExcel();
  let filename = '';
  api.stubExcel(ExcelJS, async (_, name) => { filename = name; });
  await api.exportDictationPaperXlsx(lib, task);
  const cells = sheets[0].cells;
  // 左右两栏都按本场顺序，原编号前缀对应词库。
  assert.deepEqual([4, 5].map(row => cells.get(row + ',1').value), [1, 2]);
  assert.deepEqual([4, 5].map(row => cells.get(row + ',2').value), ['A2', 'B1']);
  assert.deepEqual([4, 5].map(row => cells.get(row + ',3').value), ['A释义1', 'B释义0']);
  assert.equal(cells.get('4,6').value, 3);
  assert.equal(cells.get('4,8').value, 'A释义0');
  assert.match(filename, /听写纸-多词库-/);
});

test('single-library mark panel and paper show both numbers in shuffled order', async () => {
  const { api, library, setup } = app();
  const [lib] = setup([library('A', ['a', 'b', 'c'], 1, { dailyTargetWords: 3 })]);
  lib.words[0].originalNo = 101;
  lib.words[1].originalNo = 102;
  lib.words[2].originalNo = 103;
  const task = api.buildTodayTask(lib);
  task.taskWordIds = ['c', 'a', 'b'];
  const mark = api.renderMarkWrongPanel(lib, task);
  assert.doesNotMatch(mark, /library-tag|所属词库/);
  assert.match(mark, /<td>1<\/td>\s*<td class="original-number">103<\/td>\s*<td class="word-cell">c<\/td>/);
  lib.settings.showAnswerMeaning = true;
  assert.doesNotMatch(api.renderAnswerRevealHtml(lib.words[0], lib), /library-tag/);
  const { ExcelJS, sheets } = fakeExcel();
  api.stubExcel(ExcelJS, async () => {});
  await api.exportDictationPaperXlsx(lib, task);
  assert.equal(sheets[0].cells.get('4,1').value, 1);
  assert.equal(sheets[0].cells.get('4,2').value, '103');
  assert.equal(sheets[0].cells.get('4,3').value, 'A释义2');
});

function captureWrongImages(env) {
  const images = [];
  env.Blob = Blob;
  env.URL = { createObjectURL(blob) { images.at(-1).blob = blob; return 'blob:test'; } };
  env.document.body = { appendChild() {} };
  env.document.createElement = tag => {
    if (tag === 'a') return { click() { images.at(-1).name = this.download; }, remove() {} };
    assert.equal(tag, 'canvas');
    const text = [];
    const ctx = {
      scale() {}, fillRect() {},
      measureText(value) {
        return { width: [...value].reduce((n, c) => n + (c.charCodeAt(0) > 127 ? 64 : 32), 0),
          actualBoundingBoxAscent: 52, actualBoundingBoxDescent: 8 };
      },
      fillText(value, x, y) { text.push({ value, x, y, font: this.font }); }
    };
    return {
      getContext: () => ctx,
      toBlob(done, type) {
        images.push({ width: this.width, height: this.height, text, values: text.map(item => item.value) });
        done(new Blob([Buffer.from('ffd8ffe000104a46494600010101006000600000', 'hex')], { type }));
      }
    };
  };
  return images;
}

test('wrong sheet matches seven-row sample dimensions, typography, spacing and JPEG density', async () => {
  const { api, env } = app();
  const images = captureWrongImages(env);
  const row = { dictationNo: 11, meaning: '财务的；金融的；经济方面的', entryText: 'travelling', sourceLabel: '到期错词复查', wrongCount: 4 };
  await api.exportWrongWordDetailsJpg(Array(7).fill(row), 'sample.jpg');
  const [image] = images;
  assert.equal(image.blob.type, 'image/jpeg');
  assert.deepEqual([...new Uint8Array(await image.blob.slice(13, 18).arrayBuffer())], [1, 0, 192, 0, 192]);
  assert.deepEqual([image.width, image.height], [2664, 1064]);
  assert.deepEqual(image.values.slice(0, 5), ['听写序', '中文释义', '英文', '来源', '错次']);
  assert.equal(image.text.length, 40);
  assert.ok(image.text.every(item => item.font.includes('64px')));
  assert.equal(image.text[10].y - image.text[5].y, 128);
  assert.deepEqual(image.text.slice(5, 10).map(item => item.x), [150, 744, 1532, 2102, 2496]);
  const meaning = row.meaning.repeat(3);
  await api.exportWrongWordDetailsJpg([{ ...row, meaning }, row], 'long.jpg');
  assert.equal(images[1].text.filter(item => item.x === 744).slice(1, -1).map(item => item.value).join(''), meaning);
  assert.equal(images[1].height, 168 + 2 * 128 + 2 * 80);
});

test('combined wrong export merges libraries once in shuffled dictation order and retains numbers after reload', async () => {
  const { api, env, library, setup } = app();
  const libs = setup([library('A', ['shared', 'a']), library('B', ['SHARED', 'b'])]);
  libs.forEach(lib => lib.words.forEach((word, index) => { word.originalNo = 101 + index; }));
  libs[0].words[0].wrongCount = 2;
  // Identical local IDs in different libraries must not mix up the exported words.
  libs[1].words[1].id = libs[0].words[1].id;
  api.getData().studyPlayOrder = 'random';
  vm.runInContext('Math.random = () => 0', env);
  const task = api.planCombinedTask(libs);
  assert.deepEqual(plain(task.taskWordIds), ['combined_1', 'combined_2', 'combined_0']);
  api.getData().combinedDraftTask = task;
  const checked = ['combined_0', 'combined_2']; // Checkbox order differs from playback order.
  const summaries = api.saveCombinedResult(task, checked);
  const summary = { combined: true, task, checked, summaries };
  api.loadData();
  const details = api.getCombinedWrongWordsForSummary(summary);
  assert.deepEqual(plain(details.map(item => [item.dictationNo, item.entryText])), [[2, 'b'], [3, 'shared']]);
  assert.equal(details[1].meaning, 'A释义0；B释义0');
  assert.equal(details[1].wrongCount, 3);

  const images = captureWrongImages(env);
  await api.exportCombinedWrongWordsJpg(summary);
  assert.equal(images.length, 1);
  const { values, name } = images[0];
  assert.deepEqual([values[5], values[10]], ['2', '3']);
  assert.deepEqual([values[7], values[12]], ['b', 'shared']);
  assert.equal(values[11], 'A释义0；B释义0');
  assert.equal(values.length, 15, 'shared English must not be exported twice');
  assert.equal(name, '今日错词-多词库-' + task.date + '.jpg');

  for (const lib of api.getData().libraries) {
    await api.exportWrongWordsJpg(lib, lib.dailyRecords.at(-1));
  }
  assert.equal(images[1].values[5], '3', 'per-library export keeps whole-session numbering');
  assert.deepEqual([images[2].values[5], images[2].values[10]], ['2', '3']);

  const elements = new Map(['app', 'newTaskAfterSummary', 'exportCombinedWrongBtn'].map(id => [id, {}]));
  env.document.getElementById = id => elements.get(id) || null;
  api.stubStudyPlan();
  api.setSummary(summary);
  api.renderCombinedTodayView('summary');
  const summaryHtml = elements.get('app').innerHTML;
  assert.ok(summaryHtml.includes('id="exportCombinedWrongBtn"'), 'summary offers the merged export');
  assert.ok(!summaryHtml.includes('data-combined-export='), 'no per-library export buttons on a combined summary');
  await elements.get('exportCombinedWrongBtn').onclick();
  assert.equal(images.length, 4, 'merged export button downloads one image');
  assert.deepEqual(images.at(-1).values, values);

  // 统计页从任意一个词库的这条记录点"导出错词"，得到的也是同一份合并文件
  for (const lib of api.getData().libraries) {
    await api.exportRecordWrongWordsJpg(lib, lib.dailyRecords.at(-1), '该记录没有错词可导出。');
    assert.deepEqual(images.at(-1).values, values);
    assert.equal(images.at(-1).name, name);
  }
  assert.equal(images.length, 6);

  // 更早的旧记录没有整场听写序号，无法还原合并顺序：退回单库导出，不硬合并出重复序号
  api.getData().libraries.forEach(lib => { delete lib.dailyRecords.at(-1).dictationNumbers; });
  const [libA] = api.getData().libraries;
  await api.exportRecordWrongWordsJpg(libA, libA.dailyRecords.at(-1), '该记录没有错词可导出。');
  assert.equal(images.length, 7);
  assert.equal(images.at(-1).values[7], 'shared');
  assert.equal(images.at(-1).values.length, 10, 'legacy record exports its own library only');
});

test('combined wrong export supports one library with mistakes and an all-correct session', async () => {
  for (const allCorrect of [false, true]) {
    const { api, env, library, setup } = app();
    const libs = setup([library('A', ['a']), library('B', ['b', 'c'])]);
    const task = api.planCombinedTask(libs);
    api.getData().combinedDraftTask = task;
    const checked = allCorrect ? [] : ['combined_2'];
    const summaries = api.saveCombinedResult(task, checked);
    const images = captureWrongImages(env);
    await api.exportCombinedWrongWordsJpg({ task, checked, summaries });
    if (allCorrect) {
      assert.equal(images.length, 0);
      assert.equal(api.queuedMessages().at(-1), '本次没有错词可导出。');
    } else {
      assert.equal(images[0].values[5], '3');
      assert.equal(images[0].values[7], 'c');
    }
  }
});

test('single-library wrong export uses task positions for new and legacy records', async () => {
  const { api, env, library, setup } = app();
  const [lib] = setup([library('A', ['a', 'b', 'c'])]);
  lib.words.forEach((word, index) => { word.originalNo = 101 + index; });
  const task = api.buildTodayTask(lib, false);
  task.taskWordIds = ['c', 'a', 'b'];
  const record = api.createDailyRecord(lib, task, ['b', 'c']);
  const images = captureWrongImages(env);
  for (const legacy of [false, true]) {
    if (legacy) delete record.dictationNumbers;
    await api.exportWrongWordsJpg(lib, record);
    const { name, values } = images.at(-1);
    assert.match(name, /^今日错词-Day1-.*\.jpg$/);
    assert.deepEqual([values[5], values[10]], ['1', '3']);
    assert.deepEqual([values[7], values[12]], ['c', 'b']);
  }
});

test('wrong-pool change after generation is detected and refresh brings the new wrong word in, keeping marks, order and position', () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['a', 'b', 'c', 'dog'], 2, { dailyTargetWords: 3 }), library('B', ['e', 'f'], 1, { dailyTargetWords: 2 })]);
  libs[0].words.slice(0, 1).forEach(word => { word.firstLearnDay = 1; });
  libs[0].words[3].firstLearnDay = 1; // dog 已学过，不在新词里
  api.getData().studyPlayOrder = 'random';
  const task = api.planCombinedTask(libs);
  api.getData().combinedDraftTask = task;
  assert.equal(task.entries.some(entry => entry.word === 'dog'), false);
  assert.deepEqual(plain(api.getChangedCombinedLibraries()), []);
  // 生成后把 dog 加入错词池：页面应提示 A 有变化。
  Object.assign(libs[0].words[3], { wrongCount: 1, isPendingWrong: true, lastWrongDay: 1 });
  assert.deepEqual(plain(api.getChangedCombinedLibraries()), ['A']);
  const oldOrder = task.taskWordIds.map(id => task.entries.find(entry => entry.id === id).word);
  const checkedWord = oldOrder[2];
  task.checkedWrongWordIds = [task.taskWordIds[2]];
  task.currentIndex = 1;
  const { task: next, added, removed } = api.refreshCombinedTask();
  const wordOf = id => next.entries.find(entry => entry.id === id).word;
  assert.deepEqual(plain(added), ['dog']);
  assert.deepEqual(plain(removed), []);
  assert.deepEqual(plain(next.taskWordIds.map(wordOf)), [...oldOrder, 'dog']);
  assert.deepEqual(plain(next.checkedWrongWordIds.map(wordOf)), [checkedWord]);
  assert.equal(wordOf(next.taskWordIds[next.currentIndex]), oldOrder[1]);
  assert.equal(next.date, task.date);
  assert.deepEqual(plain(api.getChangedCombinedLibraries()), []);
  const summaries = api.saveCombinedResult(next, next.checkedWrongWordIds);
  assert.equal(summaries.length, 2);
});

test('stale single-library draft (made before wrong-pool change) is not reused for combined session', () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['a', 'dog'], 2, { dailyTargetWords: 1 }), library('B', ['e'])]);
  libs[0].words[1].firstLearnDay = 1;
  libs[0].currentDraftTask = api.buildTodayTask(libs[0], false);
  assert.equal(api.planCombinedTask(libs).entries.some(entry => entry.word === 'dog'), false);
  Object.assign(libs[0].words[1], { wrongCount: 1, isPendingWrong: true, lastWrongDay: 1 });
  assert.equal(api.planCombinedTask(libs).entries.some(entry => entry.word === 'dog'), true);
});

test('batch wrong-pool update on a library in the combined session offers refresh and applies it', async () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['a', 'dog'], 2, { dailyTargetWords: 1 }), library('B', ['e'])]);
  libs[0].words[1].firstLearnDay = 1;
  api.stubRender(); api.stubNav(); api.confirm(true);
  const task = api.planCombinedTask(libs);
  task.checkedWrongWordIds = [task.taskWordIds[0]];
  api.getData().combinedDraftTask = task;
  await api.batchUpdateWrongPool([libs[0].words[1].id], true);
  const next = api.getData().combinedDraftTask;
  assert.notEqual(next.taskId, task.taskId);
  assert.equal(next.entries.some(entry => entry.word === 'dog'), true);
  assert.equal(next.checkedWrongWordIds.length, 1);
  assert.match(api.queuedMessages().join('\n'), /新加入：dog/);
});

test('switching, creating or deleting libraries keeps a multi-library selection; single selection still follows the active library', async () => {
  const { api, library, setup } = app();
  setup([library('A', ['a']), library('B', ['b']), library('C', ['c'])]);
  api.stubAppRender(); api.confirm(true);
  const data = api.getData();
  data.studyLibraryIds = ['A', 'B'];
  api.switchLibrary('C');
  assert.equal(data.activeLibraryId, 'C');
  assert.deepEqual(plain(data.studyLibraryIds), ['A', 'B']);
  assert.deepEqual(plain(api.getStudyLibraries().map(lib => lib.libraryId)), ['A', 'B']);
  const created = api.createLibrary('D', false);
  assert.equal(data.activeLibraryId, created.libraryId);
  assert.deepEqual(plain(data.studyLibraryIds), ['A', 'B']);
  // 删掉勾选里的一个词库后只剩一个：回到单库模式，跟着当前词库。
  data.studyLibraryIds = ['A', 'B', 'C'];
  await api.deleteLibrary('C');
  assert.deepEqual(plain(data.studyLibraryIds), ['A', 'B']);
  await api.deleteLibrary('B');
  assert.deepEqual(plain(data.studyLibraryIds), [data.activeLibraryId]);
  // 单库模式：切库后今日听写跟着走。
  api.switchLibrary(created.libraryId);
  assert.deepEqual(plain(data.studyLibraryIds), [created.libraryId]);
});

test('cloud restore keeps the local multi-library selection and play order, dropping libraries gone from the cloud', () => {
  const { api, library } = app();
  const restored = () => plain({ version: '1.0.0', activeLibraryId: 'A', libraries: [library('A', ['a']), library('B', ['b'])] });
  api.setData({ version: '1.0.0', libraries: [library('A', ['a']), library('B', ['b']), library('C', ['c'])],
    activeLibraryId: 'A', studyLibraryIds: ['A', 'B', 'C'], studyPlayOrder: 'random' });
  api.replaceLocalDictationDataFromCloud(restored());
  let data = api.getData();
  assert.deepEqual(plain(data.studyLibraryIds), ['A', 'B']);
  assert.equal(data.studyPlayOrder, 'random');
  assert.deepEqual(plain(api.getStudyLibraries().map(lib => lib.libraryId)), ['A', 'B']);
  // 云端只剩一个勾选的词库时退回单库模式，跟着当前词库。
  api.setData({ version: '1.0.0', libraries: [library('A', ['a']), library('C', ['c'])],
    activeLibraryId: 'A', studyLibraryIds: ['A', 'C'], studyPlayOrder: 'ordered' });
  api.replaceLocalDictationDataFromCloud(restored());
  data = api.getData();
  assert.deepEqual(plain(data.studyLibraryIds), ['A']);
  assert.equal(data.studyPlayOrder, 'ordered');
});

test('undo of a combined session removes its record from every library together, including cloud sessions', async () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['a'], 3), library('B', ['b'], 5), library('C', ['c'], 2)]);
  const task = api.planCombinedTask(libs.slice(0, 2));
  api.getData().combinedDraftTask = task;
  api.saveCombinedResult(task, [task.entries[0].id]);
  const data = api.getData();
  const [a, b] = data.libraries;
  assert.equal(a.dailyRecords.at(-1).combinedSessionId, task.taskId);
  assert.equal(a.dailyRecords.at(-1).completedAt, b.dailyRecords.at(-1).completedAt);
  const recordIds = [a.dailyRecords.at(-1).recordId, b.dailyRecords.at(-1).recordId];
  api.stubAppRender(); api.confirm(true);
  const calls = [];
  api.stubCloudDelete(calls);
  const cBefore = JSON.stringify(data.libraries[2]);
  data.activeLibraryId = 'B';
  await api.undoLatestDailyRecord();
  assert.equal(api.getNextDayNumber(a), 3);
  assert.equal(api.getNextDayNumber(b), 5);
  assert.equal(a.words[0].wrongCount, 0);
  assert.equal(JSON.stringify(data.libraries[2]), cBefore);
  assert.deepEqual(plain(calls).sort(), [['A', recordIds[0]], ['B', recordIds[1]]].sort());
});

test('combined undo is refused when another library has newer records; single-library undo unchanged', async () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['a', 'x']), library('B', ['b'])]);
  const task = api.planCombinedTask(libs);
  api.getData().combinedDraftTask = task;
  api.saveCombinedResult(task, []);
  const data = api.getData();
  const [a, b] = data.libraries;
  a.dailyRecords.push({ recordId: 'later', dayNumber: 2, date: '2026-11-24', completedAt: '2099-01-01T00:00:00.000Z', taskWordIds: [], wrongWordIds: [] });
  api.stubAppRender(); api.confirm(true);
  data.activeLibraryId = 'B';
  await api.undoLatestDailyRecord();
  assert.equal(b.dailyRecords.length, 1);
  assert.equal(a.dailyRecords.length, 2);
  assert.match(api.queuedMessages().join('\n'), /“A”在那之后又有新的记录，无法整场撤销/);
  // 在 A 上撤销：最新一条是单库记录，只撤 A 自己，不碰 B。
  data.activeLibraryId = 'A';
  await api.undoLatestDailyRecord();
  assert.equal(a.dailyRecords.length, 1);
  assert.equal(b.dailyRecords.length, 1);
  // 再撤一次：这回是合并场次，两边一起撤。
  await api.undoLatestDailyRecord();
  assert.equal(a.dailyRecords.length, 0);
  assert.equal(b.dailyRecords.length, 0);
});

test('records without a session id (older or cloud-restored) are grouped by identical completion time and date', async () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['a']), library('B', ['b'])]);
  const at = '2026-11-20T08:00:00.000Z';
  libs[0].dailyRecords.push({ recordId: 'ra', dayNumber: 1, date: '2026-11-20', completedAt: at, taskWordIds: ['a'], wrongWordIds: [] });
  libs[1].dailyRecords.push({ recordId: 'rb', dayNumber: 1, date: '2026-11-20', completedAt: at, taskWordIds: ['b'], wrongWordIds: [] });
  api.stubAppRender(); api.confirm(true);
  await api.undoLatestDailyRecord();
  assert.equal(libs[0].dailyRecords.length + libs[1].dailyRecords.length, 0);
  // 时间相同但日期不同：不算同一场，只撤当前词库。
  libs[0].dailyRecords.push({ recordId: 'ra2', dayNumber: 1, date: '2026-11-21', completedAt: at, taskWordIds: [], wrongWordIds: [] });
  libs[1].dailyRecords.push({ recordId: 'rb2', dayNumber: 1, date: '2026-11-22', completedAt: at, taskWordIds: [], wrongWordIds: [] });
  await api.undoLatestDailyRecord();
  assert.equal(libs[0].dailyRecords.length, 0);
  assert.equal(libs[1].dailyRecords.length, 1);
});

// 从 cloudSyncUi.js 里取出自动上传校验函数单独运行（模块本身依赖 Vite 环境变量和 Supabase，无法直接 import）。
function autoUploadValidator() {
  const src = fs.readFileSync(require('node:path').join(__dirname, '../src/cloudSyncUi.js'), 'utf8');
  const pick = name => {
    const start = src.indexOf('function ' + name + '(');
    const end = src.indexOf('\n}\n', start) + 3;
    return src.slice(start, end);
  };
  const env = vm.createContext({ window: {} });
  vm.runInContext(pick('summarizeLibrary') + pick('validateLocalDataForAutoUpload'), env);
  return vm.runInContext('validateLocalDataForAutoUpload', env);
}

test('auto upload is not blocked when the active library is empty but other (combined) libraries have words', () => {
  const validate = autoUploadValidator();
  const { library } = app();
  const empty = { ...library('E', []), libraryName: '我的词库' };
  const ok = validate({ activeLibraryId: 'E', libraries: [empty, library('A', ['a']), library('B', ['b'])] });
  assert.equal(ok.valid, true, JSON.stringify(ok.reasons));
  const allEmpty = validate({ activeLibraryId: 'E', libraries: [empty, library('F', [])] });
  assert.equal(allEmpty.valid, false);
  assert.match(allEmpty.reasons.join(), /所有词库都没有单词/);
});

test('random combined preview is reused when starting, so the started order matches what was previewed', () => {
  const { api, env, library, setup } = app();
  setup([library('A', ['a', 'b', 'c']), library('B', ['d', 'e'])]);
  api.getData().studyPlayOrder = 'random';
  vm.runInContext('let seed = 1; Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }', env);
  const libs = api.getStudyLibraries();
  const preview = api.getCombinedPreview(libs);
  assert.equal(api.getCombinedPreview(libs), preview, 'repeated renders keep the same preview');
  const words = task => task.taskWordIds.map(id => task.entries.find(entry => entry.id === id).word);
  const previewed = words(preview);
  api.stubRender();
  api.startDictation();
  assert.deepEqual(plain(words(api.getData().combinedDraftTask)), plain(previewed));
  // 数据变了就重新生成预览。
  api.getData().combinedDraftTask = null;
  libs[0].settings.dailyTargetWords = 1;
  assert.notEqual(api.getCombinedPreview(libs), preview);
});

test('deleting a library that is in the combined session drops its words and keeps other marks', async () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['a', 'b']), library('B', ['c']), library('C', ['x'])]);
  api.stubAppRender(); api.confirm(true);
  const task = api.planCombinedTask(libs.slice(0, 2));
  task.checkedWrongWordIds = [task.entries.find(entry => entry.word === 'b').id];
  api.getData().combinedDraftTask = task;
  api.getData().studyLibraryIds = ['A', 'B'];
  await api.deleteLibrary('B');
  const next = api.getData().combinedDraftTask;
  assert.deepEqual(plain(next.parts.map(part => part.libraryId)), ['A']);
  assert.deepEqual(plain(next.entries.map(entry => entry.word)), ['a', 'b']);
  assert.deepEqual(plain(next.checkedWrongWordIds.map(id => next.entries.find(entry => entry.id === id).word)), ['b']);
  assert.deepEqual(plain(api.getData().studyLibraryIds), ['A']);
  assert.equal(api.saveCombinedResult(next, next.checkedWrongWordIds).length, 1);
});

test('over-60 message explains when the wrong pool alone is too large', () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', Array.from({ length: 40 }, (_, i) => 'a' + i)), library('B', Array.from({ length: 30 }, (_, i) => 'b' + i))]);
  libs.forEach(lib => lib.words.forEach(word => Object.assign(word, { firstLearnDay: 1, wrongCount: 1, isPendingWrong: true, lastWrongDay: 1 })));
  libs.forEach(lib => { lib.dailyRecords = [{ dayNumber: 1, taskWordIds: [], wrongWordIds: [] }]; });
  const task = api.planCombinedTask(libs);
  assert.match(api.combinedOverflowMessage(task), /错词池就有 70 个（A 40 个、B 30 个）.*只勾一个词库/);
  libs.forEach(lib => lib.words.forEach(word => { word.isPendingWrong = false; word.firstLearnDay = null; word.wrongCount = 0; }));
  libs.forEach(lib => { lib.settings.dailyTargetWords = 40; });
  assert.match(api.combinedOverflowMessage(api.planCombinedTask(libs)), /调小各词库的新词数/);
});

test('study plan selection travels with library settings to the cloud and back (other device adopts it)', async () => {
  const { attachStudyPlan, extractStudyPlan, STUDY_PLAN_KEY } = await import('../src/studyPlanSync.js');
  const local = { studyLibraryIds: ['B', 'A'], studyPlayOrder: 'random' };
  const uploaded = ['A', 'B', 'C'].map(id => ({ libraryId: id, settings: attachStudyPlan({ dailyTargetWords: 5 }, local, id) }));
  assert.deepEqual(uploaded[2].settings[STUDY_PLAN_KEY], { selected: false, position: null, playOrder: 'random' });
  const plan = extractStudyPlan(uploaded);
  assert.deepEqual(plan, { studyLibraryIds: ['B', 'A'], studyPlayOrder: 'random' });
  assert.equal(STUDY_PLAN_KEY in uploaded[0].settings, false, 'sync field is removed from restored library settings');
  assert.equal(extractStudyPlan([{ libraryId: 'A', settings: { dailyTargetWords: 5 } }]), null, 'old cloud data carries no plan');

  // 另一台设备：本机原来是单库，云端带来了 A+B 合并，恢复后采用云端的。
  const { api, library } = app();
  api.setData({ version: '1.0.0', libraries: [library('A', ['a']), library('B', ['b'])], activeLibraryId: 'A', studyLibraryIds: ['A'], studyPlayOrder: 'ordered' });
  api.replaceLocalDictationDataFromCloud(plain({ version: '1.0.0', activeLibraryId: 'A', libraries: [library('A', ['a']), library('B', ['b'])], ...plan }));
  assert.deepEqual(plain(api.getData().studyLibraryIds), ['B', 'A']);
  assert.equal(api.getData().studyPlayOrder, 'random');
});

test('wrong book can merge the selected libraries; actions write back to the right library by composite key', async () => {
  const { api, library, setup } = app();
  const libs = setup([library('A', ['same', 'x']), library('B', ['other'])]);
  libs[1].words[0].id = libs[0].words[0].id; // 不同词库里相同的单词 id
  libs.forEach(lib => Object.assign(lib.words[0], { firstLearnDay: 1, wrongCount: 1, isPendingWrong: true }));
  api.stubNav(); api.stubRender(); api.stubAppRender(); api.confirm(false);
  let view = api.getWrongBookLibraries();
  assert.equal(view.merged, true);
  assert.deepEqual(plain(view.libraries.map(lib => lib.libraryId)), ['A', 'B']);
  api.setWrongBookScope('current');
  assert.equal(api.getWrongBookLibraries().merged, false);
  api.setWrongBookScope(null);
  const keyB = 'B::' + libs[1].words[0].id;
  assert.equal(api.parseWrongBookKey(keyB).lib, libs[1]);
  assert.equal(api.parseWrongBookKey(libs[0].words[0].id).lib, libs[0], 'plain id still means current library');
  await api.batchUpdateWrongPool([keyB], false);
  assert.equal(libs[1].words[0].isPendingWrong, false);
  assert.equal(libs[0].words[0].isPendingWrong, true, 'same id in library A is untouched');
  api.manualUpdateWrongPool(libs[1].words[0].id, { wrongCount: 4 }, libs[1]);
  assert.equal(libs[1].words[0].wrongCount, 4);
  assert.equal(libs[0].words[0].wrongCount, 1);
  // 单库勾选时不出现合并查看。
  api.getData().studyLibraryIds = ['A'];
  view = api.getWrongBookLibraries();
  assert.equal(view.merged, false);
});

// ── 补充复查只是练习：不能顶掉正式 15 天复查，答错也不算到期复查失败 ─────────────────────
function reviewHistory({ withSupplementList = true, supplementWrong = false, dueReviewWrong = false } = {}) {
  const rec = (dayNumber, fields) => ({ recordId: 'r' + dayNumber, dayNumber, date: '2026-01-' + String(dayNumber).padStart(2, '0'),
    newWordIds: [], pendingWrongWordIds: [], delayedReviewWordIds: [], supplementReviewWordIds: [], wrongWordIds: [], ...fields });
  const day9 = rec(9, { taskWordIds: ['w'], delayedReviewWordIds: ['w'], supplementReviewWordIds: ['w'], wrongWordIds: supplementWrong ? ['w'] : [] });
  // 云端不同步补充名单：从云端恢复的记录里，补充词只出现在复查名单里
  if (!withSupplementList) delete day9.supplementReviewWordIds;
  return [
    rec(1, { taskWordIds: ['w'], newWordIds: ['w'], wrongWordIds: ['w'] }),   // 新词写错 → 进错词池
    rec(2, { taskWordIds: ['w'], pendingWrongWordIds: ['w'] }),             // 答对出池 → 正式复查 Day 17
    day9,                                                                    // 出池 7 天后被补充练习
    rec(17, { taskWordIds: ['w'], delayedReviewWordIds: ['w'], wrongWordIds: dueReviewWrong ? ['w'] : [] })
  ];
}

test('supplement practice keeps the formal 15-Day review, also for cloud-restored records without a supplement list', () => {
  for (const withSupplementList of [true, false]) {
    const { api, library, setup } = app();
    const [lib] = setup([library('A', ['w'])]);
    lib.words[0].id = 'w';
    lib.dailyRecords = reviewHistory({ withSupplementList }).slice(0, 3);
    api.recalculateLibraryState(lib, { preserveDraft: true, silent: true });
    const word = lib.words[0];
    assert.equal(word.isPendingWrong, false);
    assert.equal(word.wrongReviewDueDay, 17, 'correct supplement answer must not cancel the formal review');
    assert.equal(word.delayedReviewCompleted, false);
    assert.equal(api.getDueDelayedReviewWords(17, lib).length, 1, 'word is still due for its formal review on Day 17');

    lib.dailyRecords = reviewHistory({ withSupplementList });
    api.recalculateLibraryState(lib, { preserveDraft: true, silent: true });
    assert.equal(lib.words[0].wrongReviewDueDay, null, 'passing the real Day-17 review completes it');
    assert.equal(lib.words[0].delayedReviewCompleted, true);
  }
});

test('a wrong supplement answer returns to the wrong pool without the stubborn flag; a wrong formal review is still stubborn', () => {
  const { api, library, setup } = app();
  const [lib] = setup([library('A', ['w'])]);
  lib.words[0].id = 'w';
  lib.dailyRecords = reviewHistory({ supplementWrong: true }).slice(0, 3);
  api.recalculateLibraryState(lib, { preserveDraft: true, silent: true });
  assert.equal(lib.words[0].isPendingWrong, true);
  assert.equal(lib.words[0].isStubborn, false);

  lib.dailyRecords = reviewHistory({ dueReviewWrong: true });
  api.recalculateLibraryState(lib, { preserveDraft: true, silent: true });
  assert.equal(lib.words[0].isPendingWrong, true);
  assert.equal(lib.words[0].isStubborn, true, 'failing the real due review still marks stubborn');
});

test('a word that just left the wrong pool waits the 7-Day cooldown before supplement practice', () => {
  const { api, library, setup } = app();
  const [lib] = setup([library('A', ['w'])]);
  lib.words[0].id = 'w';
  lib.dailyRecords = reviewHistory().slice(0, 2); // 出池于 Day 2
  api.recalculateLibraryState(lib, { preserveDraft: true, silent: true });
  for (let day = 3; day <= 8; day += 1) {
    assert.equal(api.getSupplementReviewWords(day, lib).length, 0, 'not eligible on Day ' + day);
  }
  assert.equal(api.getSupplementReviewWords(9, lib).length, 1, 'eligible after 7 days');
});

test('libraries saved under the old review rule are recomputed once so cancelled formal reviews come back', () => {
  const { api, library, setup } = app();
  const [lib] = setup([library('A', ['w'])]);
  lib.words[0].id = 'w';
  lib.dailyRecords = reviewHistory().slice(0, 3);
  // 旧规则下 Day 9 的补充练习把正式复查顶掉了
  Object.assign(lib.words[0], { firstLearnDay: 1, wrongCount: 1, isPendingWrong: false, lastExitedWrongPoolDay: 2,
    wrongReviewDueDay: null, delayedReviewDay: null, delayedReviewCompleted: true, wrongReviewCompletedCount: 1 });
  lib.reviewRuleVersion = 'wrong-only-review-v1';
  api.migrateWrongReviewRule(lib);
  assert.equal(lib.reviewRuleVersion, 'wrong-only-review-v2');
  assert.equal(lib.words[0].wrongReviewDueDay, 17);
  api.migrateWrongReviewRule(lib); // 只迁移一次，之后不再重算
  assert.equal(lib.words[0].wrongReviewDueDay, 17);
});

test('calendar review unblocks a finished library, survives date corrections and replays as formal', () => {
  const { api, env, library, setup } = app();
  const [lib] = setup([library('A', ['w'])]);
  const today = date => vm.runInContext('todayDate = () => "' + date + '"', env);
  function submit(wrong) {
    const task = api.buildTodayTask(lib, false);
    const record = api.createDailyRecord(lib, task, wrong);
    api.updateWordStatsFromRecord(lib, record);
    lib.dailyRecords.push(record);
    return task;
  }
  today('2026-12-28');
  submit(['w']);
  submit([]);
  assert.equal(api.buildTodayTask(lib, false).taskWordIds.length, 0);
  assert.equal(vm.runInContext('getTodayTaskPreviewCounts().nextDate',env), '2027-01-12');
  lib.dailyRecords[1].date = '2026-12-29';
  assert.equal(vm.runInContext('getTodayTaskPreviewCounts().nextDate',env), '2027-01-13');
  today('2027-01-04');
  assert.equal(api.buildTodayTask(lib, false).taskWordIds.length, 0);
  today('2027-01-05');
  assert.deepEqual(plain(submit([]).supplementReviewWordIds), ['w']);
  today('2027-01-13');
  assert.deepEqual(plain(submit([]).sourceMap.w), ['review']);
  assert.equal(lib.words[0].wrongReviewDueDay,null);
  lib.settings.reviewDelayDays = 30;
  api.recalculateLibraryState(lib, {silent:true});
  assert.equal(lib.words[0].wrongReviewDueDay,null);
  assert.equal(lib.words[0].wrongReviewCompletedCount,1);
});

test('legacy exit date schedules a multi-library formal review even without advancing Day', () => {
  const { api, env, library, setup } = app();
  const libs = setup([library('A',['w']),library('B',['w'])]);
  libs[0].dailyRecords = reviewHistory().slice(0,2);
  api.recalculateLibraryState(libs[0],{silent:true});
  delete libs[0].words[0].reviewAnchorDay;
  vm.runInContext('todayDate = () => "2026-02-01"',env);
  const task = api.planCombinedTask(libs);
  assert.equal(task.taskWordIds.length,1);
  api.getData().combinedDraftTask = task;
  api.saveCombinedResult(task,task.taskWordIds);
  const [a,b] = api.getData().libraries;
  assert.equal(a.words[0].isStubborn,true);
  assert.equal(b.words[0].isStubborn,false);
  assert.equal(a.dailyRecords.at(-1).dayNumber,3);
});

test('many sessions on the same date cannot accelerate either review interval', () => {
  const { api, env, library, setup } = app();
  const [lib] = setup([library('A',['w'])]);
  lib.dailyRecords = reviewHistory().slice(0,2);
  api.recalculateLibraryState(lib,{silent:true});
  lib.dailyRecords.push({dayNumber:20,date:'2026-01-02',taskWordIds:[]});
  vm.runInContext('todayDate = () => "2026-01-02"',env);
  assert.equal(api.buildTodayTask(lib,false).taskWordIds.length,0);
  lib.dailyRecords[1].date = '';
  assert.deepEqual(plain(api.buildTodayTask(lib,false).sourceMap.w),['review']);
});

test('supplements fill unused places after new words', () => {
  const { api, library, setup } = app();
  const [lib] = setup([library('A',Array.from({length:70},(_,i)=>'x'+i),21,{dailyTargetWords:30,dailyReviewWords:30})]);
  lib.words.slice(0,40).forEach((w,i)=>Object.assign(w,{firstLearnDay:1,wrongCount:1,isPendingWrong:i<10,lastExitedWrongPoolDay:7}));
  const task = api.buildTodayTask(lib,false);
  assert.deepEqual(plain(api.getTaskCategoryCounts(task)),{total:60,new:30,review:20,wrong:10});
  assert.equal(task.supplementReviewWordIds.length,20);
});

test('single library defers excess pending words and rotates even when every answer is wrong', () => {
  const { api, library, setup } = app();
  const [lib] = setup([library('A',Array.from({length:61},(_,i)=>'x'+i),3)]);
  lib.words.forEach(w=>Object.assign(w,{firstLearnDay:1,wrongCount:1,isPendingWrong:true,lastWrongDay:2,manualReviewPracticePending:true}));
  const task = api.buildTodayTask(lib,false);
  assert.equal(task.taskWordIds.length,60);
  assert.equal(task.deferredWrongCount,1);
  assert.ok(!task.taskWordIds.includes('x60'));
  const record = api.createDailyRecord(lib,task,task.taskWordIds);
  api.updateWordStatsFromRecord(lib, record);
  lib.dailyRecords.push(record);
  const next = api.buildTodayTask(lib,false);
  assert.ok(next.taskWordIds.includes('x60'));
  assert.equal(next.taskWordIds.length,60);
  assert.ok(lib.words.every(w=>w.isPendingWrong));
});

test('60-question paper keeps both source IDs for duplicates, including legacy drafts', async () => {
  const { api, library, setup } = app();
  const libs = setup([library('A',Array.from({length:30},(_,i)=>'w'+i),1,{dailyTargetWords:30}),
    library('B',['w0',...Array.from({length:30},(_,i)=>'b'+i)],1,{dailyTargetWords:31})]);
  libs[0].words[0].originalNo=205;
  libs[1].words[0].originalNo=43;
  const task=api.planCombinedTask(libs);
  api.getData().combinedDraftTask=task;
  const { ExcelJS, sheets }=fakeExcel();
  api.stubExcel(ExcelJS,async()=>{});
  for(const legacy of [false,true]){
    if(legacy) task.entries.forEach(e=>e.references.forEach(r=>delete r.originalNo));
    const lib=api.getDictationLibrary();
    assert.match(api.renderMarkWrongPanel(lib,task),/A205 \/ B43/);
    await api.exportDictationPaperXlsx(lib,task);
    const sheet=sheets.at(-1);
    assert.equal(sheet.pageSetup.printArea,'A1:J33');
    assert.equal(sheet.cells.get('4,2').value,'A205 / B43');
    assert.equal(sheet.cells.get('33,6').value,60);
    assert.equal(sheet.cells.get('33,7').value,'B31');
    assert.match(sheet.cells.get('A2').value,/A · A.*B · B/);
  }
});
