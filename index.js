const path = require('path');
const express = require('express');
const cron = require('node-cron');
const TelegramBot = require('node-telegram-bot-api');
const { OpenAI, toFile } = require('openai');
const {
  generateWeeklyReport,
  generateCheckReport,
  runDailyHostDiffCheck,
  getHostDiffLastRunDate,
  getWeeklyAnnounceLastSentDate,
  markWeeklyAnnounceSent,
  chunkMessage,
} = require('./report');
const {
  checkAndSendHostReminder,
  handleReminderCallback,
  CALLBACK_PREFIX: HOST_REMINDER_CALLBACK_PREFIX,
} = require('./hostReminder');
const {
  sendWeekCards,
  handleCardCallback,
  syncCardsWithSheet,
  refreshCardsAfterHostListChange,
  reissueAnnouncePreview,
  weekSchedulerTick,
  handleWeekCallback,
  handleWeekTextReply,
  handleWeekCommand,
  reportProblem,
  sendReminderNow,
  TAKE_CALLBACK: CARD_TAKE_CALLBACK,
  PASS_CALLBACK: CARD_PASS_CALLBACK,
  UNDO_CALLBACK: CARD_UNDO_CALLBACK,
} = require('./cardButtons');
const hostAdmin = require('./hostAdmin');
const training = require('./training');
const cardButtons = require('./cardButtons');
const { generateAssistanceReport } = require('./assistance');
const { generateSeriesCheckReport } = require('./assistantsSeries');
const {
  checkForNewPrograms,
  getProgramsWatchLastRunDate,
  markProgramsWatchChecked,
  programsWatchStatus,
} = require('./programsWatch');
const nomenclature = require('./nomenclature');
const fbo = require('./fbo');
const fboPlacement = require('./fboPlacement');
const margin = require('./margin');
const { generateVerseImageBuffer } = require('./verse/generateVerseImage');
const {
  getVerseCount,
  getLastSent,
  getLastSentDate,
  getNextVerseNumber,
  setLastSent,
  ensureProgressSeeded,
  applyForceOverride,
  baliDateString,
  baliHour,
} = require('./verse/progress');
const { extractPeredachi } = require('./peredachi/extract');
const {
  isEnabled: isTranslateEnabled,
  enable: enableTranslate,
  disable: disableTranslate,
  readAll: getTranslateEnabledChats,
} = require('./translate/store');
const { detectLanguage, translateToDefaultTarget, translateReply } = require('./translate/translate');
const { isTrivialMessage } = require('./translate/trivial');
const {
  TRANSLATE_FULL_PREFIX,
  TRANSLATE_REPLY_PREFIX,
  TRANSLATED_LABEL,
  buildTranslatePrompt,
} = require('./translate/view');
const { addRecords, readAll: readPeredachi, saveAll: savePeredachi } = require('./peredachi/store');
const {
  formatKursOverview,
  formatKursDetail,
  formatMeditations,
  formatNearest,
  formatByDate,
  recordMatchesKurs,
  getNowMsk,
} = require('./peredachi/query');
const { analyzeDuplicates, isSameEvent } = require('./peredachi/dedupe');
const { validateEntry, describeEntry } = require('./peredachi/validate');
const { analyzeSplits } = require('./peredachi/split');
const { resolveStaleTimeGroups } = require('./peredachi/stale');
const { getWatchedGroupIds, looksLikeAnnouncement } = require('./peredachi/watch');
const {
  readGroupLinks,
  setGroupLink,
  ensureGroupLinksSeeded,
  resolveInviteLink,
} = require('./peredachi/groupLinks');
const { checkReminders, formatReminderMessage, getBroadcastGroupIds } = require('./peredachi/reminders');
const { extractEvent } = require('./events/extract');
const { validateEvent } = require('./events/validate');
const { fillTimezones } = require('./events/timezone');
const { buildConfirmationText } = require('./events/format');
const { readAll: readEvents, addEvent } = require('./events/store');
const { analyzePhoto, isConfigured: gabarityConfigured } = require('./gabarity/extract');
const { saveArticlesFile, findArticle } = require('./gabarity/articles');
const { buildResultText: buildGabarityText } = require('./gabarity/format');
const { isTrustedUser } = require('./auth');
const prihod = require('./prihod/flow');
const fotoFlow = require('./prihod/fotoFlow');
const { isKnownItem } = require('./proekty/items');
const { getDay: getProDay, toggleItem: toggleProItem } = require('./proekty/store');
const { buildProMessage, NOOP_CALLBACK: PRO_NOOP_CALLBACK, TOGGLE_PREFIX: PRO_TOGGLE_PREFIX } = require('./proekty/view');
const {
  PROJECTS: ZAD_PROJECTS,
  looksLikeTaskMessage,
  parseTaskMessage,
  isConfigured: zadachiConfigured,
} = require('./zadachi/items-parser');
const { addTask, markDone, getOpenTasks } = require('./zadachi/store');
const {
  buildTaskAddedText,
  buildTasksListMessage,
  NOOP_CALLBACK: ZAD_NOOP_CALLBACK,
  DONE_PREFIX: ZAD_DONE_PREFIX,
} = require('./zadachi/view');
const { getPrinciple } = require('./dnevnik/principles');
const { SLOTS, EVENING_SUMMARY, baliMinutesNow, slotMinutes, formatSlotTime } = require('./dnevnik/schedule');
const {
  addSentSlot,
  hasEntry: hasDnevnikEntry,
  getById: getDnevnikEntryById,
  getOldestPending,
  countPending,
  getMissedToday,
  getDay: getDnevnikDay,
  saveAnswer,
  getRecent: getRecentDnevnik,
  getNextPrincipleNumber,
  setLastPrincipleSent,
  getEveningSummaryDate,
  setEveningSummaryDate,
} = require('./dnevnik/store');
const { parseDnevnikBatch, parseSinglePrincipleFallback, isConfigured: dnevnikConfigured } = require('./dnevnik/parse');
const {
  buildSlotMessage,
  buildDnevnikConfirmation,
  buildDnevnikSummary,
  buildMissedListMessage,
  buildDayReport,
  buildDayReportShort,
  buildPrincipleDetail,
  buildUnansweredKeyboard,
  SELECT_CALLBACK_PREFIX: DNEVNIK_SELECT_PREFIX,
} = require('./dnevnik/view');
const {
  buildRootMenu,
  buildSectionMessage,
  SECTION_PREFIX: MENU_SECTION_PREFIX,
  ROOT_CALLBACK: MENU_ROOT_CALLBACK,
  RUN_PREFIX: MENU_RUN_PREFIX,
} = require('./menu');

// Раньше необработанный отказ промиса (например Telegram отклоняет
// sendMessage с "message is too long") валил весь процесс — Node превращает
// необработанный rejected promise в необработанное исключение. При polling
// это означало бесповоротный крэш-луп: контейнер перезапускается, Telegram
// повторно отдаёт то же самое незаквитованное обновление (offset не
// продвинулся), тот же обработчик падает снова — и так до бесконечности,
// пока не поправишь код руками. Логируем и продолжаем работать вместо
// падения — единичная неудачная отправка не должна укладывать всего бота.
process.on('unhandledRejection', (err) => {
  console.error('Необработанный отказ промиса:', err && err.message ? err.message : err);
});
process.on('uncaughtException', (err) => {
  console.error('Необработанное исключение:', err && err.message ? err.message : err);
});

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
// Отдаёт события, добавленные через /new, — public/afisha.html подтягивает
// их на клиенте поверх захардкоженного списка (см. fetch('/api/events') там).
app.get('/api/events', (req, res) => {
  res.json(readEvents());
});
// «Календарь помощников» — страница /helpers и её JSON (только чтение таблицы, без ИИ).
require('./helpersApi').registerHelpers(app);
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`HTTP-сервер запущен на порту ${port}`));

const token = process.env.BOT_TOKEN;
const openaiKey = process.env.OPENAI_API_KEY;
const myChatId = process.env.MY_CHAT_ID;
// Час (по Бали) воскресной автоотправки /weekly — см. секцию ниже.
const WEEKLY_ANNOUNCE_HOUR = Number(process.env.WEEKLY_ANNOUNCE_HOUR) || 10;

if (!token) {
  console.error('BOT_TOKEN не задан! Добавьте переменную окружения BOT_TOKEN.');
  process.exit(1);
}

if (!myChatId) {
  console.warn('MY_CHAT_ID не задан — ежедневная отправка изречений отключена.');
}

ensureProgressSeeded();
applyForceOverride();
ensureGroupLinksSeeded();

// allowed_updates: помимо обычных — chat_member (вступил/вышел из группы). Telegram
// присылает их только если бот АДМИНИСТРАТОР группы (см. hostAdmin.js).
const bot = new TelegramBot(token, {
  polling: {
    params: {
      allowed_updates: [
        'message', 'edited_message', 'channel_post', 'edited_channel_post', 'inline_query', 'chosen_inline_result',
        'callback_query', 'shipping_query', 'pre_checkout_query', 'poll', 'poll_answer', 'my_chat_member', 'chat_member', 'chat_join_request',
      ],
    },
  },
});
require('./ozonMsg').installMarker(bot); // 🛍️ первой строкой во всех личных сообщениях про Озон
// Елена, 30.12.2026: все озоновские рассылки бота выключены (задачи теперь из таблицы Алины).
// Команды по запросу работают. Вернуть рассылки: OZON_NOTIFY=1 в Railway.
const OZON_NOTIFY = process.env.OZON_NOTIFY === '1';
const ozonCron = (expr, fn) => { if (OZON_NOTIFY) cron.schedule(expr, fn); };
const openai = openaiKey ? new OpenAI({ apiKey: openaiKey, maxRetries: 0, timeout: 60000 }) : null;

// /приход: фото накладной → xlsx остатков для Ozon (prihod/flow.js)
const prihodHooks = prihod.init(bot, { isTrustedUser });
// /остатки_фото (/вк): фото этикетки + остаток → семья артикулов → «Применить» → остатки в Озон (prihod/fotoFlow.js)
const fotoHooks = fotoFlow.init(bot, { isTrustedUser });

console.log('Бот запущен и слушает сообщения...');

// Регистрация меню Telegram (кнопка слева от поля ввода, setMyCommands).
// Раньше здесь мерджился отдельный список из 4 волонтёрских команд поверх
// того, что уже было настроено — из-за этого фиолетовая кнопка показывала
// устаревший узкий список. Теперь вся навигация идёт через /menu (см.
// menu.js) — полная замена (не merge) на единственный пункт, чтобы кнопка
// открывала ровно то же меню из 8 разделов, что и ручной ввод /menu.
(async () => {
  const ours = [{ command: 'menu', description: 'Главное меню — все разделы' }];
  try {
    await bot.setMyCommands(ours);
    console.log(`[commands] setMyCommands: ${ours.map((c) => '/' + c.command).join(' ')}`);
  } catch (err) {
    console.error('[commands] не удалось зарегистрировать команды:', err.message);
  }
})();

// Подтверждение в логах, что список групп с включённым переводом (см.
// translate/store.js) действительно пережил рестарт/передеплой — читается
// с /data (Railway Volume), не из памяти процесса, поэтому валиден сразу
// после старта, ничего отдельно "прогревать" не нужно.
const translateEnabledChats = getTranslateEnabledChats();
console.log(
  translateEnabledChats.length > 0
    ? `[translate] перевод включён в группах: ${translateEnabledChats.join(', ')}`
    : '[translate] перевод пока не включён ни в одной группе (/translate_on)'
);

let botId = null;
bot.getMe().then((me) => {
  botId = me.id;
}).catch((err) => {
  console.error('Не удалось получить информацию о боте:', err.message);
});

bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;
  await bot.sendMessage(
    chatId,
    'Привет! 🙏 Я твой бот-помощник.\n\nЯ умею отвечать на сообщения, напоминать о делах (просто напиши "напомни ... в 15:00 ...") и собирать отчёты по расписанию (/weekly, /check).'
  );
  const { text, reply_markup } = buildRootMenu();
  await bot.sendMessage(chatId, text, { reply_markup });
});

// Главное меню — чистая справка поверх существующих команд, ничего не
// меняет и не требует захода в раздел: все команды по-прежнему работают
// напрямую. См. menu.js за структурой разделов.
bot.onText(/^\/menu(?:@\S+)?$/, async (msg) => {
  const { text, reply_markup } = buildRootMenu();
  await bot.sendMessage(msg.chat.id, text, { reply_markup });
});

bot.on('callback_query', async (query) => {
  const data = query.data || '';
  if (data !== MENU_ROOT_CALLBACK && !data.startsWith(MENU_SECTION_PREFIX)) return;

  const view =
    data === MENU_ROOT_CALLBACK ? buildRootMenu() : buildSectionMessage(data.slice(MENU_SECTION_PREFIX.length));

  if (!view) {
    await bot.answerCallbackQuery(query.id, { text: 'Раздел не найден' });
    return;
  }

  try {
    await bot.editMessageText(view.text, {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      reply_markup: view.reply_markup,
    });
    await bot.answerCallbackQuery(query.id);
  } catch (err) {
    console.error('[menu] ошибка навигации:', err.message);
    await bot.answerCallbackQuery(query.id, { text: 'Ошибка' });
  }
});

// Кнопки под разделами /menu (см. menu.js: RUN_PREFIX) — каждая просто
// вызывает ту же функцию, что и голая команда без аргументов, никакой
// отдельной логики здесь нет. Ссылки на exec*/handleReportCommand/
// runDiffCheck ниже безопасны, несмотря на то что определены дальше по
// файлу — это function-объявления, они поднимаются (hoisting) целиком, с
// телом, до выполнения первой строки модуля.
// Аргумент-required команды (ближайший/дата/добавить/удалить) вызываются с
// пустым аргументом — то же самое, что голая команда без текста: покажут
// использование/подсказку, реальный аргумент всё равно нужно напечатать
// (кнопка не может собрать свободный текст) — см. menu.js.
const MENU_RUN_HANDLERS = {
  new: execNew,
  dnevnik: execDnevnikSummary,
  dnevnik_princip: (chatId) => execDnevnikPrincip(chatId, null),
  dnevnik_day: execDnevnikDay,
  dnevnik_kratko: execDnevnikDayShort,
  verse: execVerse,
  progress: execProgress,
  check: (chatId) => handleReportCommand(chatId, 'проверку по текущей неделе', generateCheckReport),
  weekly: (chatId) => handleReportCommand(chatId, 'полный обзор недели', generateWeeklyReport),
  next_week: (chatId, chatType) => (chatType === 'private' ? execNextWeek(chatId) : undefined),
  autocheck: (chatId) => runDiffCheck(chatId, { updateLastRunDate: false, announceNoChange: true }),
  assistenty: execAssistenty,
  check_assistants: execCheckAssistants,
  novye_programy: (chatId) => runProgramsWatchCheck(chatId, { announceNoChange: true }),
  kursy: execKursy,
  kurs1: (chatId) => execKursDetail(chatId, '1'),
  kurs2: (chatId) => execKursDetail(chatId, '2'),
  kurs3: (chatId) => execKursDetail(chatId, '3'),
  kurs4: (chatId) => execKursDetail(chatId, '4'),
  kurs5: (chatId) => execKursDetail(chatId, '5'),
  kurs6: (chatId) => execKursDetail(chatId, '6'),
  meditacii: execMeditacii,
  blizhaishiy: (chatId) => execBlizhaishiy(chatId, ''),
  data: (chatId) => execData(chatId, ''),
  dobavit: (chatId) => execDobavit(chatId, ''),
  udalit: (chatId) => execUdalit(chatId, ''),
  dubli: execDubli,
  razdelit: execRazdelit,
  ustarevshie: execUstarevshie,
  gruppy: (chatId) => execGruppy(chatId, ''),
  obnovitssylki: execObnovitSsylki,
  bezgruppy: execBezgruppy,
  gabarity: execGabarity,
  z: execZ,
  marzha: execMarzha,
  translate_on: (chatId, chatType) => execTranslateOn(chatId, chatType),
  translate_off: execTranslateOff,
  pro: execPro,
  zadacha: execZadachaUsage,
  zadachi: execZadachi,
};

bot.on('callback_query', async (query) => {
  const data = query.data || '';
  if (!data.startsWith(MENU_RUN_PREFIX)) return;

  const chatId = query.message?.chat.id;
  const chatType = query.message?.chat.type;
  const handler = MENU_RUN_HANDLERS[data.slice(MENU_RUN_PREFIX.length)];

  if (!chatId || !handler) {
    await bot.answerCallbackQuery(query.id, { text: 'Команда не найдена' });
    return;
  }

  try {
    await handler(chatId, chatType);
    await bot.answerCallbackQuery(query.id);
  } catch (err) {
    console.error('[menu] ошибка выполнения команды из кнопки:', err.message);
    await bot.answerCallbackQuery(query.id, { text: 'Ошибка' });
  }
});

// Временная диагностическая команда — узнать chat_id текущего чата (например,
// чтобы прописать его в WATCHED_GROUP_IDS). Доступна всем, без ограничений.
bot.onText(/^\/chatid(?:@\S+)?$/, (msg) => {
  const thread = msg.message_thread_id != null ? `\nНомер темы (message_thread_id): ${msg.message_thread_id}` : '\nТема: нет message_thread_id (обычный чат или тема General)';
  bot.sendMessage(msg.chat.id, `ID этого чата: ${msg.chat.id}${thread}`, msg.message_thread_id != null ? { message_thread_id: msg.message_thread_id } : {});
});

// Email сервисного аккаунта Google — чтобы дать ему доступ к таблице. Из ключа
// читаем ТОЛЬКО client_email; остальное (private_key и т.д.) не показываем и не логируем.
function readServiceAccountEmail() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const email = JSON.parse(text).client_email;
    return typeof email === 'string' && email ? email : null;
  } catch {
    return null;
  }
}

bot.onText(/^\/sa_email(?:@\S+)?$/, (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  const email = readServiceAccountEmail();
  bot.sendMessage(
    msg.chat.id,
    email
      ? `Email сервисного аккаунта:\n${email}`
      : 'GOOGLE_SERVICE_ACCOUNT_JSON не задан или не читается (нужен JSON ключа или его base64).'
  );
});

// ===== Заказы Озона → таблица (ordersReport.js), этап диагностики =====
const ordersReport = require('./ordersReport');
function ordersDiagCommand(re, run) {
  bot.onText(re, async (msg) => {
    if (!isTrustedUser(msg.chat.id)) return;
    try {
      const text = await run();
      for (const chunk of ordersReport.splitMessage(text)) await bot.sendMessage(msg.chat.id, chunk);
    } catch (err) {
      console.error('[orders]', err.message);
      await bot.sendMessage(msg.chat.id, `Не получилось 😔 ${err.message}`);
    }
  });
}
ordersDiagCommand(/^\/заказы_шапка(?:@\S+)?$/, ordersReport.headersMessage);
ordersDiagCommand(/^\/заказы_зависимости(?:@\S+)?$/, ordersReport.dependenciesMessage);
bot.onText(/^\/заказы_отчёт(?:@\S+)?(?:\s+([\s\S]+))?$/, async (msg, match) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    await bot.sendMessage(msg.chat.id, 'Собираю заказы Озона… это может занять несколько минут ⏳');
    const text = await ordersReport.runOrdersReport(match[1] || '');
    for (const chunk of ordersReport.splitMessage(text)) await bot.sendMessage(msg.chat.id, chunk);
  } catch (err) {
    console.error('[orders]', err.message);
    await bot.sendMessage(msg.chat.id, `Не получилось 😔 ${err.message}`);
  }
});
bot.onText(/^\/заказы_отправление(?:@\S+)?(?:\s+([\s\S]+))?$/, async (msg, match) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    await bot.sendMessage(msg.chat.id, 'Смотрю отправления… до пары минут ⏳');
    for (const chunk of ordersReport.splitMessage(await ordersReport.inspectPostings(match[1] || 'случайные'))) await bot.sendMessage(msg.chat.id, chunk);
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Не получилось 😔 ${err.message}`);
  }
});
ordersDiagCommand(/^\/заказы_проба(?:@\S+)?$/, ordersReport.reportProbeMessage);
ordersDiagCommand(/^\/заказы_ozon_поля(?:@\S+)?$/, ordersReport.ozonFieldsMessage);

// ===== Напоминания =====
function parseReminder(text) {
  const timeMatch = text.match(/(\d{1,2})[:.](\d{2})/);
  if (!/напомни/i.test(text) || !timeMatch) return null;
  const hours = parseInt(timeMatch[1], 10);
  const minutes = parseInt(timeMatch[2], 10);
  if (hours > 23 || minutes > 59) return null;
  return { hours, minutes };
}

function scheduleReminder(chatId, hours, minutes, message) {
  const baliOffsetMs = 8 * 60 * 60 * 1000;
  const nowBali = new Date(Date.now() + baliOffsetMs);
  const targetBali = new Date(nowBali);
  targetBali.setHours(hours, minutes, 0, 0);
  if (targetBali <= nowBali) {
    targetBali.setDate(targetBali.getDate() + 1);
  }
  const delayMs = targetBali.getTime() - nowBali.getTime();

  setTimeout(() => {
    bot.sendMessage(chatId, `🔔 Напоминание!\n\n${message}`);
  }, delayMs);

  return targetBali;
}

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text;

  // Напоминания, /new-сессии, уточнение /габариты и эхо-заглушка ниже — все
  // это 1:1 функции для личного чата с Elena/доверенными людьми, не для
  // группы. Без этого гварда отключение Privacy Mode для мониторинга
  // передач (WATCHED_GROUP_IDS) заодно включило бы эхо-ответы на каждое
  // сообщение в отслеживаемой группе и случайные срабатывания парсера
  // напоминаний на любую фразу вида "... в 15:00 ...".
  if (msg.chat.type !== 'private') return;

  if (!text || text.startsWith('/')) return;

  // «да» / «нет» ОТВЕТОМ на превью Анонса или напоминания (Елене) — решение
  // отправлять/не отправлять в группу; обычный текст сюда не попадает.
  if (await training.handleTextReply(bot, msg)) return;
  if (await handleWeekTextReply(bot, msg)) return;

  // Уточнение стороны измерения (/габариты) перехватывает свободный текст
  // первым — пока сессия ждёт ответа "ширина/длина/высота", это сообщение
  // не должно попасть ни в напоминания, ни в /new, ни в эхо-ответ.
  if (await handleGabarityClarification(chatId, text)) {
    return;
  }

  // Ответ Елены текстом внутри /приход (правка количества/суммы/товара).
  if (await prihodHooks.handleText(msg)) return;
  if (await fotoHooks.handleText(msg)) return;

  // Активная сессия /new перехватывает свободный текст первой — иначе он
  // упал бы либо в парсер напоминаний, либо в эхо-ответ ниже.
  if (eventSessions.has(chatId)) {
    await handleEventDescription(chatId, text);
    return;
  }

  // Неотвеченная запись шестиразового дневника перехватывает свободный
  // текст следующей — FIFO (самый старый неотвеченный слот). Не привязана
  // к жёсткому окну времени, как гарантированные session-таймауты выше:
  // Elena сама сказала, что хочет отвечать когда получится, а не по
  // дедлайну, поэтому запись просто ждёт в /data/dnevnik.json, пока не
  // придёт текст или голос.
  if (await handleDnevnikPendingText(chatId, text)) {
    return;
  }

  // Задачи/встречи по проектам в формате "Название: текст" — тоже
  // перехватываются здесь, до напоминаний и эхо-ответа, иначе ушедшая на
  // сохранение задача попала бы вдобавок ещё и в заглушку-эхо ниже.
  if (await handleTaskMessage(chatId, text)) {
    return;
  }

  const reminder = parseReminder(text);
  if (reminder) {
    scheduleReminder(chatId, reminder.hours, reminder.minutes, text);
    const timeStr = `${String(reminder.hours).padStart(2, '0')}:${String(reminder.minutes).padStart(2, '0')}`;
    bot.sendMessage(chatId, `✅ Хорошо, напомню в ${timeStr} по Бали!`);
    return;
  }

  bot.sendMessage(chatId, `Я получил твоё сообщение: "${text}"\n\n(Пока я просто эхо — скоро научусь большему)`);
});

// ===== Шестиразовый дневник =====
// Шесть раз в день (SLOTS в dnevnik/schedule.js) бот присылает принцип из
// десяти (dnevnik/principles.js), по кругу. Ответ (текст или голос) через
// Anthropic API раскладывается либо на плюс+посвящение, либо на минус через
// четыре противосилы (dnevnik/parse.js), и сохраняется в /data/dnevnik.json.

// chatId -> entryId. Заполняется нажатием кнопки под /дневник_день или под
// вечерним автосписком (см. bot.on('callback_query') ниже) — самый надёжный
// способ ответить: никакого угадывания моделью, какой принцип имеется в
// виду, кнопка уже это однозначно зафиксировала. Не персистится на диск —
// это чисто UI-удобство, переживать рестарт контейнера ему не обязательно.
const dnevnikSelectedEntryId = new Map();

// Telegram отклоняет сообщения длиннее 4096 символов ошибкой 400 — и что
// критично, необработанная ошибка в async-обработчике роняла ВЕСЬ процесс
// бота (unhandled promise rejection). После перехода на полные списки
// примеров Gold Клуб длинные отчёты (/дневник_день, вечерний список,
// подтверждение с несколькими принципами) стали регулярно превышать лимит.
// Всегда шлём дневник через это — режет на части по chunkMessage (границы
// абзацев), reply_markup (кнопки) — только на последний кусок.
// parse_mode: 'HTML' — dnevnik/view.js оборачивает строку принципа в <b>, а
// весь пользовательский/AI-текст экранирует (escapeHtml/safe), так что
// разметка не ломается на случайных "<"/"&"/">" в надиктованном тексте.
async function sendDnevnikMessage(chatId, text, options = {}) {
  const chunks = chunkMessage(text);
  for (let i = 0; i < chunks.length; i += 1) {
    const isLast = i === chunks.length - 1;
    await bot.sendMessage(chatId, chunks[i], { parse_mode: 'HTML', ...(isLast ? options : {}) });
  }
}

function saveDnevnikResult(entry, rawText, result) {
  saveAnswer(entry.id, { rawText, pluses: result.pluses, minuses: result.minuses });
}

// Перехватывает свободный текст/голос под дневник. Порядок приоритета:
// 1) запись, явно выбранная нажатием кнопки — "гарантированный" принцип:
//    модель ОБЯЗАНА привязать к нему хоть что-то (см. parseDnevnikBatch),
//    а если всё-таки не привяжет — есть аварийный одиночный fallback;
// 2) живой слот (в пределах 30-минутного окна, автоматически по расписанию)
//    — тот же гарантированный статус;
// 3) если ни того, ни другого нет, но сегодня есть пропущенные — пробует
//    разобрать свободный текст как вечерний пакетный ответ, без гарантии.
//
// В любом случае модели передаётся список ВСЕХ сейчас открытых принципов
// (не только один) — Elena часто рассказывает сразу несколько историй в
// одном сообщении, и раньше при "гарантированном" одиночном принципе
// вторая история просто терялась. Теперь распределяется по всем, кого
// реально коснулась.
//
// Возвращает true, если сообщение обработано как дневник (и обработка в
// bot.on('message')/bot.on('voice') должна остановиться), иначе false — и
// сообщение уходит дальше по цепочке (задача/напоминание/эхо) как обычно.
async function handleDnevnikPendingText(chatId, rawText) {
  if (!dnevnikConfigured) return false;

  const selectedId = dnevnikSelectedEntryId.get(chatId);
  dnevnikSelectedEntryId.delete(chatId); // выбор одноразовый — использовали и сбросили, даже если запись устарела

  let primaryEntry = null;
  if (selectedId) {
    const selectedEntry = getDnevnikEntryById(selectedId);
    if (selectedEntry && !selectedEntry.answeredAt) primaryEntry = selectedEntry;
  }
  if (!primaryEntry) {
    const liveEntry = getOldestPending();
    if (liveEntry) primaryEntry = liveEntry;
  }

  const today = baliDateString();
  const candidateEntries = new Map(); // id -> entry, чтобы не задвоить
  for (const e of getMissedToday(today)) candidateEntries.set(e.id, e);
  if (primaryEntry) candidateEntries.set(primaryEntry.id, primaryEntry);

  if (candidateEntries.size === 0) return false; // сегодня вообще нечего разбирать — не перехватываем

  const entries = [...candidateEntries.values()];
  const candidatePrinciples = entries.map((e) => getPrinciple(e.principleNumber));
  const primaryNumber = primaryEntry ? primaryEntry.principleNumber : null;

  try {
    let results = await parseDnevnikBatch(candidatePrinciples, primaryNumber, rawText);

    // Гарантия: если был "прямой" принцип (кнопка/живой слот), а модель его
    // всё равно не включила — аварийный одиночный разбор именно под него,
    // чтобы ответ никогда не терялся молча.
    if (primaryEntry && !results.some((r) => r.principleNumber === primaryEntry.principleNumber)) {
      const fallback = await parseSinglePrincipleFallback(getPrinciple(primaryEntry.principleNumber), rawText);
      results = [...results, fallback];
    }

    if (results.length === 0) {
      // Без гарантированного принципа (чистый вечерний случай) — либо
      // сообщение вообще не про дневник (молча отдаём дальше), либо это
      // была попытка ответить, но не удалось связать ни с чем конкретным.
      if (/принцип/i.test(rawText)) {
        const numbers = candidatePrinciples.map((p) => p.number).join(', ');
        await bot.sendMessage(
          chatId,
          `Не смогла точно понять, к какому из пропущенных принципов (№${numbers}) это относится 😔 Попробуй начать с номера явно, например: "принцип 2: ...".`
        );
        return true;
      }
      return false;
    }

    for (const result of results) {
      const entry = entries.find((e) => e.principleNumber === result.principleNumber);
      if (!entry) continue;
      saveDnevnikResult(entry, rawText, result);
    }
    // Намеренно НЕ напоминаем здесь о других неотвеченных записях — Elena
    // явно попросила не подвязывать один ответ к следующему: пропущенное
    // само уйдёт в вечерний список, никакого "довеска" мидень.
    await sendDnevnikMessage(chatId, buildDnevnikConfirmation(results));
    return true;
  } catch (err) {
    console.error('[dnevnik] ошибка разбора ответа:', err.message);
    await bot.sendMessage(chatId, 'Не получилось разобрать запись 😔 Попробуй переформулировать ещё раз.');
    return true;
  }
}

// Ручная проверка вне расписания — присылает принцип (по умолчанию тот, что
// должен был бы прийти следующим по ротации; можно указать конкретный номер,
// например "/дневник_принцип 5"), не сдвигая реальную ротацию (аналог
// /verse). Создаёт настоящую "живую" запись с обычным 30-минутным окном —
// можно по-настоящему ответить и получить полноценный разбор, не дожидаясь
// реального времени слота.
// requestedNumber — null для голого вызова (кнопка/команда без номера) —
// тогда берётся следующий по ротации, как и раньше.
async function execDnevnikPrincip(chatId, requestedNumber) {
  const principleNumber =
    requestedNumber && requestedNumber >= 1 && requestedNumber <= 10 ? requestedNumber : getNextPrincipleNumber();
  const principle = getPrinciple(principleNumber);

  // test-<timestamp> как slotIndex — не пересекается с реальными 1..6,
  // поэтому не мешает ежедневной ротации и дедупликации настоящих слотов.
  addSentSlot({
    dateBali: baliDateString(),
    slotIndex: `test-${Date.now()}`,
    principleNumber,
    sentAt: new Date().toISOString(),
  });

  await sendDnevnikMessage(chatId, buildSlotMessage(principle, '?'));
}

bot.onText(/^\/дневник_принцип(?:@\S+)?(?:\s+(\d{1,2}))?$/, (msg, match) => {
  execDnevnikPrincip(msg.chat.id, match[1] ? Number(match[1]) : null);
});

// Последние записи + сколько ещё живых, не отвеченных.
async function execDnevnikSummary(chatId) {
  const recent = getRecentDnevnik(10);
  const pending = countPending();
  await sendDnevnikMessage(chatId, buildDnevnikSummary(recent, pending));
}

bot.onText(/^\/дневник(?:@\S+)?$/, (msg) => {
  execDnevnikSummary(msg.chat.id);
});

// Отчёт за сегодня одним текстом — удобно копировать и отправлять партнёру
// по практике (кармическому или по щедрости). Тестовые записи (через
// /дневник_принцип с номером) сюда не попадают — только настоящие слоты дня.
// Под неотвеченными — кнопки: нажатие однозначно связывает следующий ответ
// с конкретным принципом, надёжнее, чем угадывание текста.
async function execDnevnikDay(chatId) {
  const today = baliDateString();
  const entries = getDnevnikDay(today);
  const unanswered = entries.filter((e) => !e.answeredAt);
  const reply_markup = buildUnansweredKeyboard(unanswered);
  await sendDnevnikMessage(chatId, buildDayReport(today, entries), reply_markup ? { reply_markup } : undefined);
}

bot.onText(/^\/дневник_день(?:@\S+)?$/, (msg) => {
  execDnevnikDay(msg.chat.id);
});

// Краткая версия того же отчёта — специально для пересылки партнёру по
// практике: у плюса только посвящение, у минуса только сожаление, без
// текста/радости/опоры/антидота/решения. Полная версия (/дневник_день)
// остаётся для собственной подробной рефлексии. Кнопки под неотвеченными —
// чтобы сразу увидеть, каких принципов не хватает, и дописать их, не
// переключаясь на /дневник_день, перед тем как отправлять отчёт партнёру.
async function execDnevnikDayShort(chatId) {
  const today = baliDateString();
  const entries = getDnevnikDay(today);
  const unanswered = entries.filter((e) => !e.answeredAt);
  const reply_markup = buildUnansweredKeyboard(unanswered);
  await sendDnevnikMessage(chatId, buildDayReportShort(today, entries), reply_markup ? { reply_markup } : undefined);
}

bot.onText(/^\/дневник_кратко(?:@\S+)?$/, (msg) => {
  execDnevnikDayShort(msg.chat.id);
});

// Отправляет слот, если наступило его время по Бали и он ещё не отправлялся
// сегодня. Проверка каждые 5 минут (как ежедневное изречение) — если тик
// пропущен (рестарт контейнера), следующая проверка сама досылает слот, не
// пропуская день. Идём по SLOTS по порядку, чтобы при катап-апе (например,
// бот был выключен несколько часов) принципы уходили по одному, а не все
// разом одним сообщением.
async function checkAndSendDnevnikSlots() {
  if (!myChatId) return;

  const today = baliDateString();
  const nowMinutes = baliMinutesNow();

  for (const slot of SLOTS) {
    if (nowMinutes < slotMinutes(slot)) continue; // время слота ещё не наступило

    const slotId = `${today}#${slot.index}`;
    // addSentSlot сам защищает от повторной отправки (проверяет id) — но
    // читать принцип/слать сообщение нужно ДО вызова addSentSlot, поэтому
    // проверяем явно и тут же, чтобы не отправить одно и то же дважды при
    // двух тиках подряд.
    if (hasDnevnikEntry(slotId)) continue;

    const principleNumber = getNextPrincipleNumber();
    const principle = getPrinciple(principleNumber);

    try {
      await sendDnevnikMessage(myChatId, buildSlotMessage(principle, slot.index));
      addSentSlot({ dateBali: today, slotIndex: slot.index, principleNumber, sentAt: new Date().toISOString() });
      setLastPrincipleSent(principleNumber);
    } catch (err) {
      console.error('[dnevnik] ошибка отправки слота:', err.message);
      break; // не продолжаем катап-ап этим же тиком, если сеть/телеграм сейчас недоступны
    }
  }
}

cron.schedule('*/5 * * * *', checkAndSendDnevnikSlots);

// В 21:45 по Бали (после последнего слота 19:30, с запасом) — если за
// сегодня остались пропущенные слоты, присылает список, чтобы Elena могла
// одним сообщением разобрать всё перед сном. Отправляется максимум один раз
// в день (флаг eveningSummaryDate в /data/dnevnik_progress.json).
async function checkAndSendEveningDnevnikSummary() {
  if (!myChatId) return;

  const today = baliDateString();
  if (getEveningSummaryDate() === today) return; // уже отправляли сегодня

  const nowMinutes = baliMinutesNow();
  if (nowMinutes < EVENING_SUMMARY.hour * 60 + EVENING_SUMMARY.minute) return;

  const missed = getMissedToday(today);
  if (missed.length > 0) {
    const reply_markup = buildUnansweredKeyboard(missed);
    await sendDnevnikMessage(myChatId, buildMissedListMessage(missed), reply_markup ? { reply_markup } : undefined);
  }
  setEveningSummaryDate(today); // отмечаем в любом случае — и когда пропусков нет, чтобы не проверять весь остаток дня
}

cron.schedule('*/5 * * * *', checkAndSendEveningDnevnikSummary);

// Нажатие кнопки под /дневник_день или вечерним автосписком — фиксирует
// выбор (dnevnikSelectedEntryId) и сразу присылает полную карточку принципа
// (весь список примеров, не усечённый). Следующий текст/голос от Elena
// уйдёт именно на эту запись — см. приоритет в handleDnevnikPendingText.
bot.on('callback_query', async (query) => {
  const data = query.data || '';
  if (!data.startsWith(DNEVNIK_SELECT_PREFIX)) return;

  const chatId = query.message.chat.id;
  const entryId = data.slice(DNEVNIK_SELECT_PREFIX.length);
  const entry = getDnevnikEntryById(entryId);

  if (!entry) {
    await bot.answerCallbackQuery(query.id, { text: 'Запись не найдена' });
    return;
  }
  if (entry.answeredAt) {
    await bot.answerCallbackQuery(query.id, { text: 'Уже отвечено' });
    return;
  }

  dnevnikSelectedEntryId.set(chatId, entryId);
  await bot.answerCallbackQuery(query.id);
  await sendDnevnikMessage(chatId, buildPrincipleDetail(getPrinciple(entry.principleNumber)));
});

// ===== Голосовые сообщения =====
async function transcribeVoice(buffer, attempts = 3) {
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const file = await toFile(buffer, 'voice.ogg', { type: 'audio/ogg' });
      return await openai.audio.transcriptions.create({
        file,
        model: 'whisper-1',
        language: 'ru',
      });
    } catch (err) {
      lastErr = err;
      const transient =
        err.code === 'ECONNRESET' ||
        err.cause?.code === 'ECONNRESET' ||
        err.status === undefined ||
        err.status >= 500;
      console.error(`Попытка ${attempt}/${attempts} не удалась:`, err.message);
      if (!transient || attempt === attempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
  throw lastErr;
}

bot.on('voice', async (msg) => {
  const chatId = msg.chat.id;
  const inGroup = msg.chat.type !== 'private';

  // В группах бот молчит на голосовые: ни "Слушаю...", ни эхо-транскрипта, ни
  // сообщений об ошибках. Единственное исключение — голосовой ответ
  // собеседнику после нажатия "💬 Ответить" (переводчик, включённый в этой
  // группе явной командой): это реакция на кнопку, не на обычное сообщение.
  if (inGroup && (!isTranslateEnabled(chatId) || !pendingTranslateReply.has(pendingReplyKey(chatId, msg.from?.id)))) {
    return;
  }

  if (!openai) {
    if (!inGroup) bot.sendMessage(chatId, 'Распознавание голоса пока не настроено 😔');
    return;
  }

  try {
    if (!inGroup) bot.sendMessage(chatId, 'Слушаю... 🎧');

    const fileId = msg.voice.file_id;
    const fileLink = await bot.getFileLink(fileId);

    const response = await fetch(fileLink);
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const transcription = await transcribeVoice(buffer);

    // Голосовой ответ собеседнику после "💬 Ответить" в группе — та же логика,
    // что и для текста (handleTranslateReplyText), просто на транскрипте.
    // Актуально только в группах, поэтому дневник (личный чат) не задет.
    if (inGroup) {
      await handleTranslateReplyText(chatId, msg.from?.id, msg.message_id, transcription.text);
      return; // в группе — никакого дневника и эхо-транскрипта дальше
    }

    // Голосовой ответ на дневник перехватывается той же функцией, что и
    // текстовый — сначала живой слот (окно 30 минут), затем, если живого
    // нет, но сегодня есть пропущенные — как вечерний пакетный разбор.
    const handledAsDnevnik = await handleDnevnikPendingText(chatId, transcription.text);
    if (handledAsDnevnik) return;

    bot.sendMessage(chatId, `Я услышал:\n\n"${transcription.text}"\n\n(Пока просто показываю распознанный текст — скоро научусь красиво его оформлять)`);
  } catch (err) {
    console.error('Ошибка распознавания голоса:', err.message);
    console.error('Детали:', err.cause || err.code || err.name || 'нет доп. деталей');
    console.error('Полный стек:', err.stack);
    if (!inGroup) bot.sendMessage(chatId, 'Не получилось распознать голос 😔 Попробуй ещё раз.');
  }
});

// ===== Отчёты =====
async function handleReportCommand(chatId, label, generate) {
  try {
    await bot.sendMessage(chatId, `Собираю ${label}... 📊 Секунду.`);

    const { text, totalEvents, failedTabs, debug, extraTexts = [] } = await generate();

    // parse_mode: 'HTML' — report.js's buildCheckMessage/buildWeeklyMessage
    // bold the program name and link it to its tab whenever a host is still
    // needed (escaping every dynamic value from the spreadsheet along the
    // way; see escapeHtml there). Without this, the <b>/<a> tags they emit
    // would show up as literal text instead of being rendered.
    for (const chunk of chunkMessage(text)) {
      await bot.sendMessage(chatId, chunk, { parse_mode: 'HTML' });
    }
    // More than 5 tags: the rest go in follow-up messages of 5 (Telegram notifies only 5 per message).
    for (const extra of extraTexts) {
      await bot.sendMessage(chatId, extra, { parse_mode: 'HTML' });
    }

    if (failedTabs.length > 0) {
      await bot.sendMessage(
        chatId,
        `⚠️ Не удалось загрузить данные из вкладок:\n${failedTabs.join('\n')}\n\nОтчёт составлен по остальным вкладкам (событий найдено: ${totalEvents}).`
      );
    }

    // Отладочная сводка по вкладкам — только в логи Railway, не в Telegram.
    if (debug) {
      console.log(debug);
    }
  } catch (err) {
    console.error('Ошибка формирования отчёта:', err.message);
    console.error(err.stack);
    bot.sendMessage(chatId, `Не получилось собрать отчёт 😔 ${err.message}`);
  }
}

bot.onText(/\/weekly\b/, (msg) => {
  handleReportCommand(msg.chat.id, 'полный обзор недели', generateWeeklyReport);
});

bot.onText(/\/(check|report)\b/, (msg) => {
  handleReportCommand(msg.chat.id, 'проверку по текущей неделе', generateCheckReport);
});

// /следующая_неделя (он же /next_week) — РОВНО то же, что уходит в
// воскресной авторассылке (sendWeekCards: шапка + карточка на каждый эфир
// следующей Пн-Вс недели БЕЗ хоста, кнопки под каждой), просто по запросу в
// любой день, в тот чат, где вызвана. Не трогает markWeeklyAnnounceSent —
// вызов вручную никак не связан с "отправляли ли уже сегодня" авторассылки.
// /weekly и /check остаются в старом виде. В группах команду выполняет
// только доверенный пользователь (иначе любой участник мог бы засыпать
// группу ~25 сообщениями), кнопка из /menu в группах не работает.
async function execNextWeek(chatId, { inGroup = false } = {}) {
  try {
    if (!inGroup) await bot.sendMessage(chatId, 'Собираю расписание на следующую неделю... 📊 Секунду.');
    const result = await sendWeekCards(bot, chatId, { requireComplete: inGroup, reviewChatId: myChatId ? Number(myChatId) : null });

    if (result.aborted === 'needsReview') {
      // Сомнительные эфиры: в группу ничего не ушло, Анонс с пометкой «Нужна
      // проверка» отправлен Елене в личку (см. cardButtons.js: sendWeekCards).
      console.log(`[next-week] нужна проверка: сомнительных карточек ${result.doubts}; в группу не отправлено`);
    } else if (result.aborted === 'empty') {
      await bot.sendMessage(chatId, 'На следующей неделе нет запланированных сессий.');
    } else if (result.aborted === 'allCovered') {
      await bot.sendMessage(chatId, 'На следующей неделе у всех эфиров уже есть хост 🎉 — просить некого.');
    } else if (result.aborted === 'failedTabs') {
      await bot.sendMessage(chatId, `⚠️ Часть вкладок не загрузилась, расписание не отправлено (неполное в группу не публикую):\n${result.failedTabs.join('\n')}`);
    } else if (result.failedTabs.length > 0) {
      await bot.sendMessage(chatId, `⚠️ Не удалось загрузить данные из вкладок:\n${result.failedTabs.join('\n')}\n\nРасписание составлено по остальным вкладкам.`);
    }
  } catch (err) {
    console.error('[next-week] ошибка отправки расписания:', err.message);
    bot.sendMessage(chatId, `Не получилось отправить расписание 😔 ${err.message}`).catch(() => {});
  }
}
//
// БЫЛО: `\b` на конце регулярки. `\b` в JS считает "словом" только
// [A-Za-z0-9_] — кириллица в это множество не входит, так что сразу после
// "...неделя" (без ASCII-хвоста типа "@botname") это НЕ граница слова
// (обе стороны "не словные"), и вся регулярка молча не матчилась. Отсюда
// полная тишина без единой ошибки в логах: bot.onText просто никогда не
// вызывал хендлер. Английская альтернатива next_week была не затронута —
// ASCII-буквы \b считает нормально. Заменено на тот же анкорный
// `^...(?:@\S+)?$`, что уже используют все остальные кириллические
// команды в этом файле (/автопроверка, /дубли, /группы и т.д.) — там
// \b вообще не участвует.
bot.onText(/^\/(следующая_неделя|next_week)(?:@\S+)?$/, (msg) => {
  const inGroup = msg.chat.type !== 'private';
  if (inGroup && !isTrustedUser(msg.from?.id)) return;
  execNextWeek(msg.chat.id, { inGroup });
});

// ===== "Одна карточка — одно сообщение": ✅ I'll take it / ❌ Can't do it / Undo =====
// Так устроены воскресная рассылка и /next_week (sendWeekCards). Нажимать
// могут только хосты; правила резерва, ограничения платформы и сверка с
// таблицей (syncCardsWithSheet, ниже рядом с периодической проверкой хостов)
// — см. cardButtons.js.
bot.on('callback_query', (query) => {
  const data = query.data || '';
  // Ответы Елене-вопросам о хостах (вышел из группы / вступил / снять бронь).
  if (data.startsWith('hw:') || data.startsWith('hr:')) {
    hostAdmin.onCallback(bot, query).catch((err) => console.error('[hosts] ошибка обработки кнопки:', err.message));
    return;
  }
  // Кнопки под превью Анонса/напоминания (Елене): «Отправить в группу» / «Не
  // отправлять» — см. cardButtons.js: weekSchedulerTick.
  if (data.startsWith('wk:')) {
    handleWeekCallback(bot, query);
    return;
  }
  // Превью напоминания об обучении «Хочу быть хостом» (Елене) — training.js.
  if (data.startsWith('tr:')) {
    Promise.resolve(training.handleCallback(bot, query)).catch((err) => reportProblem(bot, 'training-cb', `Не получилось обработать кнопку напоминания об обучении: ${err.message}`, 0).catch(() => {}));
    return;
  }
  // Карточки в напоминании — копии карточек Анонса с теми же кнопками, так что
  // нажатия приходят сюда же; см. cardButtons.js.
  if (data !== CARD_TAKE_CALLBACK && data !== CARD_PASS_CALLBACK && data !== CARD_UNDO_CALLBACK) return;
  handleCardCallback(bot, query);
});

// ===== Напоминание за 2 дня до эфира без хоста + счётчик "❌ Не могу" =====
// Отдельная от воскресного анонса проверка (см. hostReminder.js). Цель —
// группа из VOLUNTEER_GROUP_ID; пока переменная не задана, уходит в личку
// Elena (MY_CHAT_ID), чтобы ничего не терялось и её можно было переслать.
// НА ПАУЗЕ по просьбе Elena: ежедневная проверка не запускается, пока не
// задано HOST_REMINDER_ENABLED=1 (код и обработчик кнопок остаются).
const hostReminderChatId = process.env.VOLUNTEER_GROUP_ID || myChatId;
const hostReminderEnabled = process.env.HOST_REMINDER_ENABLED === '1';

bot.on('callback_query', (query) => {
  if (!(query.data || '').startsWith(HOST_REMINDER_CALLBACK_PREFIX)) return;
  handleReminderCallback(bot, query);
});

if (!hostReminderEnabled) {
  console.log('[host-reminder] на паузе (HOST_REMINDER_ENABLED не задан) — проверка не запускается');
} else if (hostReminderChatId) {
  if (!process.env.VOLUNTEER_GROUP_ID) {
    console.log('[host-reminder] VOLUNTEER_GROUP_ID не задан — напоминания уходят в личку MY_CHAT_ID');
  }
  cron.schedule('*/5 * * * *', async () => {
    try {
      await checkAndSendHostReminder(bot, hostReminderChatId);
    } catch (err) {
      console.error('[host-reminder] ошибка проверки:', err.message);
    }
  });
}

// ===== Страж акций Ozon (см. actionsGuard.js) =====
// /акции — только чтение: что сейчас в акциях от Ozon. Убирает товары только
// после нажатия «Убрать» (или сразу, если задано ACTIONS_AUTO_REMOVE=1).
// Проверка раз в 4 часа (ACTIONS_CHECK_HOURS), ошибка — одно сообщение и ретрай раз в час.
const actionsGuard = require('./actionsGuard');
const ACTIONS_GUARD_HOUR = Number(process.env.ACTIONS_GUARD_HOUR) || 9;
const ACTIONS_REMOVE_CB = 'ag:remove';
let actionsGuardRunning = false;

const actionsKeyboard = {
  inline_keyboard: [[
    { text: '🗑 Убрать всё из акций', callback_data: ACTIONS_REMOVE_CB },
  ]],
};

async function runActionsCheck(chatId, { notifyIfEmpty }) {
  const snap = await actionsGuard.snapshot();
  const total = snap.reduce((s, a) => s + a.productIds.length, 0);
  if (!total) {
    if (notifyIfEmpty) await bot.sendMessage(chatId, actionsGuard.formatSnapshot(snap));
    return;
  }
  // Ozon с 12.10.2026 блокирует deactivate («unified price logic») — пока без кнопки удаления.
  if (process.env.ACTIONS_API_REMOVE !== '1') {
    await bot.sendMessage(chatId, `⚠️ ${actionsGuard.formatSnapshot(snap)}\n\nOzon не даёт убрать товары через ключ — уберите вручную в кабинете.`);
    return;
  }
  if (process.env.ACTIONS_AUTO_REMOVE === '1') {
    const report = await actionsGuard.removeAll(snap);
    await bot.sendMessage(chatId, `Нашла товары в акциях от Ozon и убрала:\n${report}`);
    return;
  }
  await bot.sendMessage(chatId, `⚠️ ${actionsGuard.formatSnapshot(snap)}\n\nУбрать их из акций?`, {
    reply_markup: actionsKeyboard,
  });
}

bot.onText(/^\/(акции|actions)(?:@\S+)?$/, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  if (!actionsGuard.isConfigured()) {
    await bot.sendMessage(msg.chat.id, 'Ключ OZON_ACTIONS_API_KEY ещё не подключён (нужен Deploy в Railway).');
    return;
  }
  try {
    await runActionsCheck(msg.chat.id, { notifyIfEmpty: true });
  } catch (err) {
    console.error('[actions-guard] ошибка ручной проверки:', err.message);
    await bot.sendMessage(msg.chat.id, `Не получилось проверить акции 😔 ${err.message}`);
  }
});

bot.on('callback_query', async (query) => {
  if (query.data !== ACTIONS_REMOVE_CB) return;
  const chatId = query.message?.chat?.id;
  try { await bot.answerCallbackQuery(query.id); } catch { /* ignore */ }
  if (!chatId || !isTrustedUser(query.from?.id)) return;
  try {
    const snap = await actionsGuard.snapshot();
    if (!snap.length) {
      await bot.sendMessage(chatId, actionsGuard.formatSnapshot(snap));
      return;
    }
    const report = await actionsGuard.removeAll(snap);
    await bot.sendMessage(chatId, `Готово:\n${report}\n\nПроверьте через /акции, что список пуст.`);
  } catch (err) {
    console.error('[actions-guard] ошибка удаления:', err.message);
    await bot.sendMessage(chatId, `Не получилось убрать товары 😔 ${err.message}`);
  }
});

// Проверка раз в ACTIONS_CHECK_HOURS (по умолчанию 4) часа. Тишина, пока чисто;
// о новом товаре в акциях пишет сразу (повторно о том же наборе — нет);
// раз в день в ACTIONS_GUARD_HOUR — короткое «проверка работает».
async function checkActionsPeriodic() {
  if (!actionsGuard.isConfigured() || !myChatId || actionsGuardRunning) return;
  const everyMs = (Number(process.env.ACTIONS_CHECK_HOURS) || 4) * 60 * 60 * 1000;
  const state = actionsGuard.getState();
  const now = Date.now();
  if (state.lastCheckAt && now - state.lastCheckAt < everyMs) return;
  if (state.lastErrorAt && now - state.lastErrorAt < 60 * 60 * 1000) return;
  actionsGuardRunning = true;
  try {
    const snap = await actionsGuard.snapshot();
    const ids = snap.flatMap((a) => a.productIds.map((id) => `${a.id}:${id}`)).sort();
    const key = ids.join(',');
    const patch = { lastCheckAt: now, errorNotified: false, lastErrorAt: null };
    if (ids.length && key !== state.lastAlertKey) {
      await bot.sendMessage(myChatId, `⚠️ ${actionsGuard.formatSnapshot(snap)}\n\nOzon не даёт убрать товары через ключ — уберите вручную в кабинете.`);
      patch.lastAlertKey = key;
    } else if (!ids.length) {
      patch.lastAlertKey = '';
    }
    const today = baliDateString();
    if (state.lastCheckDate !== today && baliHour() >= ACTIONS_GUARD_HOUR) {
      if (!ids.length) await bot.sendMessage(myChatId, '✅ Акции Ozon: проверка работает, товаров в акциях нет.');
      patch.lastCheckDate = today;
    }
    actionsGuard.patchState(patch);
  } catch (err) {
    console.error('[actions-guard] ошибка проверки:', err.message);
    if (!state.errorNotified) {
      try { await bot.sendMessage(myChatId, `Не получилось проверить акции Ozon 😔 ${err.message}\nПовторю через час.`); } catch { /* ignore */ }
    }
    actionsGuard.patchState({ errorNotified: true, lastErrorAt: Date.now() });
  } finally {
    actionsGuardRunning = false;
  }
}

ozonCron('*/5 * * * *', checkActionsPeriodic);

// ===== Контрольные точки (controlPoints.js) + разбор «Детализации начислений» =====
const controlPoints = require('./controlPoints');
const accrualsReport = require('./accrualsReport');
const ozonMsg = require('./ozonMsg');

async function checkControlPoints() {
  if (!myChatId) return;
  try {
    const today = baliDateString();
    const due = controlPoints.dueNow(today, baliHour(), baliMinutesNow() % 60);
    for (const p of due) await controlPoints.send(bot, myChatId, p, today);
    if (due.length) controlPoints.markReminded(due.map((p) => p.id), today);
    const sup = controlPoints.supportDue(today, baliHour());
    for (const p of sup) await ozonMsg.sendParts(bot, myChatId, controlPoints.formatSupport(p, today));
    if (sup.length) controlPoints.markSupportSent(sup.map((p) => p.id));
  } catch (err) {
    console.error('[control] ошибка:', err.message);
  }
}
ozonCron('*/5 * * * *', checkControlPoints);

bot.onText(/^\/контроль(?:@\S+)?$/, (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  ozonMsg.sendParts(bot, msg.chat.id, controlPoints.list(baliDateString()));
});
bot.onText(/^\/контроль_готово(?:@\S+)?\s+(\S+)/, (msg, m) => {
  if (!isTrustedUser(msg.chat.id)) return;
  const p = controlPoints.done(m[1]);
  bot.sendMessage(msg.chat.id, p ? controlPoints.formatDone(p) : 'Не нашёл такой точки. Список: /контроль');
});
bot.onText(/^\/контроль_добавить(?:@\S+)?\s+(\d{1,2}\.\d{1,2})\s+([\s\S]+)/, (msg, m) => {
  if (!isTrustedUser(msg.chat.id)) return;
  const p = controlPoints.add(m[1], m[2].trim(), baliDateString().slice(0, 4));
  bot.sendMessage(msg.chat.id, p ? `Добавил на ${m[1]}: ${p.title}` : 'Формат: /контроль_добавить 25.10 что проверить');
});

// Файл «Детализация начислений» (xlsx): сводка + сравнение с прошлым + закрытие точек.
async function handleAccrualsDocument(chatId, document) {
  try {
    const fileLink = await bot.getFileLink(document.file_id);
    const buffer = Buffer.from(await (await fetch(fileLink)).arrayBuffer());
    const { text, to } = accrualsReport.process(buffer);
    await bot.sendMessage(chatId, text);
    const closed = controlPoints.closeByReport(to);
    if (closed.length) await bot.sendMessage(chatId, '✅ Закрыл контрольные точки: ' + closed.map((p) => p.title).join('; '));
    return true;
  } catch (err) {
    if (String(err.message).startsWith(accrualsReport.NOT_REPORT_PREFIX)) return false;
    console.error('[accruals] ошибка разбора:', err.message);
    await bot.sendMessage(chatId, `Не получилось разобрать отчёт 😔 ${err.message}`);
    return true;
  }
}

// ===== Письма Ozon от Google Apps Script (ozonMail.js) =====
// POST /ozon-mail (X-Secret = OZON_MAIL_SECRET) → классификация → алерт Елене.
const ozonMail = require('./ozonMail');
if (myChatId) ozonMail.register(app, { bot, chatId: myChatId, enabled: OZON_NOTIFY });

const isOwnerPrivate = (msg) => msg.chat.type === 'private' && myChatId && String(msg.chat.id) === String(myChatId);

// ===== Напоминания про проверки Ozon, которые делает Claude (ozonReminders.js) =====
const ozonReminders = require('./ozonReminders');
async function checkOzonReminders() {
  if (!myChatId) return;
  try {
    const today = baliDateString();
    const weekday = new Date(Date.now() + 8 * 3600 * 1000).getUTCDay();
    for (const r of ozonReminders.dueNow(today, baliMinutesNow(), weekday)) {
      await ozonReminders.send(bot, myChatId, r);
      ozonReminders.markSent(r.id, today); // помечаем только после успешной отправки — при сбое уйдёт на следующем тике
    }
  } catch (err) {
    console.error('[ozon-reminders] ошибка:', err.message);
  }
}
ozonCron('*/5 * * * *', checkOzonReminders);
bot.onText(/^\/напомнить_озон(?:@\S+)?(?:\s+([\s\S]*))?$/, (msg, m) => {
  if (!isOwnerPrivate(msg)) return;
  if (!m[1] || !m[1].trim()) { bot.sendMessage(msg.chat.id, ozonReminders.list()); return; }
  const r = ozonReminders.add(m[1], baliDateString());
  bot.sendMessage(msg.chat.id, r ? `Добавлено: ${r.date.slice(8)}.${r.date.slice(5, 7)} ${r.time} — ${r.title}` : 'Формат: /напомнить_озон 20.11 09:00 | название | текст');
});

// ===== Таблица «Задания менеджерам» → лист «Елена (Ozon)» (tasksSheet.js, только чтение) =====
// 08:00 по Бали (TASKS_SHEET_HOUR, catch-up раз в 5 мин, после обновления таблицы скриптом ~07:30): Елене в личку ТОЛЬКО
// действительно новые задачи; нет новых — тишина (SHEET_EMPTY_NOTICE=1 — «новых задач нет»). /задания — что новое прямо сейчас, без записи.
// (/задачи занята личным списком задач — zadachi/, поэтому команда по таблице — /задания.)
const tasksSheet = require('./tasksSheet');
let tasksSheetRunning = false;
async function checkTasksSheet() {
  if (!myChatId || tasksSheetRunning) return;
  const today = baliDateString();
  if (!tasksSheet.dueToday(today, baliHour())) return;
  const st = tasksSheet.readState();
  if (st.lastErrorAt && Date.now() - st.lastErrorAt < 60 * 60 * 1000) return; // после ошибки — тихий ретрай раз в час
  tasksSheetRunning = true;
  try {
    await tasksSheet.check({ today, send: (text) => ozonMsg.sendParts(bot, myChatId, text) });
  } catch (err) {
    console.error('[tasks-sheet] ошибка:', err.message);
    try {
      if (st.errorNotifiedDate !== today) { // сообщение об ошибке — не чаще раза в сутки
        await bot.sendMessage(myChatId, `🛍️📋 Не получилось прочитать таблицу заданий 😔 ${err.message}`);
        tasksSheet.patchState({ errorNotifiedDate: today });
      }
    } catch { /* ignore */ }
    tasksSheet.patchState({ lastErrorAt: Date.now() });
  } finally { tasksSheetRunning = false; }
}
ozonCron('*/5 * * * *', checkTasksSheet);
bot.onText(/^\/(задания|tasks)(?:@\S+)?$/i, async (msg) => {
  if (!isOwnerPrivate(msg)) return;
  if (tasksSheetRunning) { await bot.sendMessage(msg.chat.id, '🛍️📋 Проверка уже идёт, секунду…'); return; }
  tasksSheetRunning = true;
  try {
    const r = await tasksSheet.preview();
    await ozonMsg.sendParts(bot, msg.chat.id, r.text);
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `🛍️📋 Не получилось прочитать таблицу заданий 😔 ${err.message}`);
  } finally { tasksSheetRunning = false; }
});

bot.onText(/^\/почта(?:@\S+)?$/, (msg) => {
  if (!isOwnerPrivate(msg)) return;
  bot.sendMessage(msg.chat.id, ozonMail.recentSummary(10));
});
bot.onText(/^\/почта_скрипт(?:@\S+)?$/, async (msg) => {
  if (!isOwnerPrivate(msg)) return;
  const r = ozonMail.buildScript();
  await bot.sendMessage(msg.chat.id, r.text);
  if (r.ok) await bot.sendMessage(msg.chat.id, 'Как поставить: script.google.com → Новый проект → вставь код → выбери функцию setup → «Выполнить» (разреши доступ к Gmail) → один раз. Дальше скрипт сам проверяет почту раз в час.');
});

// Понедельник 10:00 по Бали — напоминание про «Детализацию начислений».
ozonCron('*/5 * * * *', async () => {
  if (!myChatId) return;
  try {
    const today = baliDateString();
    const weekday = new Date(Date.now() + 8 * 3600 * 1000).getUTCDay();
    if (!ozonMail.weeklyReminderDue(today, weekday, baliHour())) return;
    await ozonMsg.sendParts(bot, myChatId, ozonMsg.build({ title: 'Понедельник — пришли отчёт «Детализация начислений»', why: 'ловим неожиданные списания и платные подписки.', period: ozonMsg.periodLine(today, accrualsReport.lastReportTo()), body: ozonMail.WEEKLY_TEXT.split('\n').slice(1).join('\n') }));
    ozonMail.markWeeklyReminder(today);
  } catch (err) {
    console.error('[ozon-weekly] ошибка:', err.message);
  }
});

// ===== Страж платных списаний Ozon (см. feesWatch.js) =====
// Раз в день после FEES_WATCH_HOUR (10:00 по Бали): новые/платные списания —
// сразу в личку; тишина, если нового нет. Раз в месяц с FEES_REMINDER_DAY —
// напоминание проверить «Витрину услуг» (автоподключение заранее не видно).
const feesWatch = require('./feesWatch');
const feesKnown = require('./feesKnown');
const FEES_WATCH_HOUR = Number(process.env.FEES_WATCH_HOUR) || 10;
const FEES_REMINDER_DAY = Number(process.env.FEES_REMINDER_DAY) || 25;
let feesWatchRunning = false;

async function checkFeesPeriodic() {
  if (!feesWatch.isConfigured() || !myChatId || feesWatchRunning) return;
  const state = feesWatch.getState();
  const today = baliDateString();
  const now = Date.now();
  if (baliHour() < FEES_WATCH_HOUR) return;
  if (state.lastCheckDate === today) return;
  if (state.lastErrorAt && now - state.lastErrorAt < 60 * 60 * 1000) return;
  feesWatchRunning = true;
  try {
    // Новая логика (2026-11-18): только новый вид списания или рост известной платной услуги >30%; обязательное молчит.
    const monthKey = today.slice(0, 7);
    const ops = await feesWatch.listOperations(2 * feesWatch.LOOKBACK_DAYS);
    const ev = feesWatch.evaluate(ops, state, today, feesKnown);
    if (ev.alerts.length) {
      await ozonMsg.sendParts(bot, myChatId, feesWatch.formatAlerts(ev.alerts));
      feesWatch.patchState(ev.patch); // сразу запоминаем отправленное — при сбое ниже оно не придёт второй раз
    }
    const dg = feesWatch.monthlyDigest({ ...state, ...ev.patch }, today, feesKnown);
    if (dg.text) await ozonMsg.sendParts(bot, myChatId, dg.text);
    const alerts = ev.alerts.filter((a) => a.type !== 'growth');
    const patch = { lastCheckDate: today, ...ev.patch, ...dg.patch, errorNotified: false, lastErrorAt: null };
    patch.monthly = feesWatch.trackMonthly(alerts, state, today);
    const due = feesWatch.prewarnDue({ ...state, monthly: patch.monthly }, today);
    if (due.length) {
      await bot.sendMessage(myChatId, feesWatch.formatPrewarn(due));
      const pw = { ...(state.prewarned || {}) };
      due.forEach((i) => { pw[i.key] = true; });
      patch.prewarned = pw;
    }
    const day = Number(today.slice(8, 10));
    if (day >= FEES_REMINDER_DAY && state.lastReminderMonth !== monthKey) {
      await bot.sendMessage(myChatId, ozonMsg.build({ title: 'Конец месяца — проверь, что платное отключено', why: 'Озон может сам подключить Premium, «Звёздные товары», бренд-программы и отзывы на новый месяц.', period: ozonMsg.periodLine(today, accrualsReport.lastReportTo()), body: '' }) + '\n\n' + ['premium', 'звёзд', 'бренд', 'отзыв'].map((w) => feesWatch.howTo(w)).join('\n\n') + '\n\nОзон может подключить их сам на следующий месяц (1-го числа он уже переподключал подписки).');
      patch.lastReminderMonth = monthKey;
    }
    feesWatch.patchState(patch);
  } catch (err) {
    console.error('[fees-watch] ошибка проверки:', err.message);
    if (!state.errorNotified) {
      try { await bot.sendMessage(myChatId, `Не получилось проверить списания Ozon 😔 ${err.message}\nПовторю через час.`); } catch { /* ignore */ }
    }
    feesWatch.patchState({ errorNotified: true, lastErrorAt: Date.now() });
  } finally {
    feesWatchRunning = false;
  }
}

ozonCron('*/5 * * * *', checkFeesPeriodic);


// /озон_знаю — какие виды списаний бот не считает новыми (feesKnown.js): без аргументов — список,
// «название» — обязательное (молчим), «платное название» — платная услуга, о которой знаешь. /озон_забыть — убрать.
bot.onText(/^\/озон_знаю(?:@\S+)?(?:\s+([\s\S]+))?$/i, (msg, m) => {
  if (!isTrustedUser(msg.chat.id)) return;
  const arg = (m[1] || '').trim();
  if (!arg) { ozonMsg.sendParts(bot, msg.chat.id, `🛍️ Что я знаю про списания Ozon\n\n${feesKnown.list()}`); return; }
  const paid = /^платн\S*\s+/i.test(arg);
  const r = feesKnown.add(paid ? arg.replace(/^платн\S*\s+/i, '') : arg, paid ? 'paid' : 'mandatory');
  bot.sendMessage(msg.chat.id, r ? `Запомнил: «${r.name}» — ${paid ? 'платное, о котором ты знаешь (молчу, пока не вырастет больше чем на 30%)' : 'обязательное (молчу всегда)'}.` : 'Напиши название: /озон_знаю логистика');
});
bot.onText(/^\/озон_забыть(?:@\S+)?\s+([\s\S]+)$/i, (msg, m) => {
  if (!isTrustedUser(msg.chat.id)) return;
  bot.sendMessage(msg.chat.id, feesKnown.remove(m[1].trim()) ? `Убрал «${m[1].trim()}» из списка — снова буду сообщать.` : 'Такого названия в списке нет. Список: /озон_знаю');
});

bot.onText(/^\/(списания_debug|fees_debug)(?:@\w+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    const d = await feesWatch.debugSample();
    const text = JSON.stringify(d, null, 1);
    for (let i = 0; i < text.length; i += 3500) await bot.sendMessage(msg.chat.id, text.slice(i, i + 3500));
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Не получилось: ${err.message}`);
  }
});

bot.onText(/^\/(списания|fees)(?:@\w+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  if (!feesWatch.isConfigured()) {
    await bot.sendMessage(msg.chat.id, 'Не заданы OZON_API_KEY / OZON_CLIENT_ID в Railway.');
    return;
  }
  try {
    const summary = feesWatch.summarize(await feesWatch.listOperations(7));
    await bot.sendMessage(msg.chat.id, `Списания Ozon за 7 дней:\n${feesWatch.formatSummary(summary)}`);
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Не получилось: ${err.message}`);
  }
});

// ===== Страж возвратов Ozon (см. returnsWatch.js) =====
// Понедельник, с RETURNS_WATCH_HOUR (9:00 по Бали; catch-up раз в 5 мин) и по
// /возвраты_контроль: потерянные возвраты и отмены — Елене коротким списком.
// Одно и то же дважды не шлём (состояние на Volume). Бот ничего не нажимает.
const returnsWatch = require('./returnsWatch');
const RETURNS_WATCH_HOUR = Number(process.env.RETURNS_WATCH_HOUR) || 9;
let returnsWatchRunning = false;

async function checkReturnsWeekly() {
  if (!returnsWatch.isConfigured() || !myChatId || returnsWatchRunning) return;
  const state = returnsWatch.getState();
  const today = baliDateString();
  const weekday = new Date(Date.now() + 8 * 3600 * 1000).getUTCDay();
  if (weekday !== 1 || baliHour() < RETURNS_WATCH_HOUR) return;
  if (state.lastWeeklyDate === today) return;
  if (state.lastErrorAt && Date.now() - state.lastErrorAt < 60 * 60 * 1000) return;
  returnsWatchRunning = true;
  try {
    const found = returnsWatch.classify(await returnsWatch.listReturns());
    const fresh = returnsWatch.pickNew(found, state.sent || {});
    if (fresh.length) {
      for (const part of returnsWatch.splitMessage(returnsWatch.formatReport(fresh))) await bot.sendMessage(myChatId, part);
    }
    returnsWatch.patchState({
      lastWeeklyDate: today,
      sent: returnsWatch.markSent(state.sent || {}, fresh),
      errorNotified: false,
      lastErrorAt: null,
    });
  } catch (err) {
    console.error('[returns-watch] ошибка проверки:', err.message);
    if (!state.errorNotified) {
      try { await bot.sendMessage(myChatId, `Не получилось проверить возвраты Ozon 😔 ${err.message}\nПовторю через час.`); } catch { /* ignore */ }
    }
    returnsWatch.patchState({ errorNotified: true, lastErrorAt: Date.now() });
  } finally {
    returnsWatchRunning = false;
  }
}

ozonCron('*/5 * * * *', checkReturnsWeekly);

// По команде — полная картина на сегодня; «уже сообщали» не трогает.
bot.onText(/^\/(возвраты_контроль|returns_check)(?:@\w+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  if (!returnsWatch.isConfigured()) {
    await bot.sendMessage(msg.chat.id, 'Не заданы OZON_API_KEY / OZON_CLIENT_ID в Railway.');
    return;
  }
  try {
    await bot.sendMessage(msg.chat.id, 'Смотрю возвраты Ozon…');
    const found = returnsWatch.classify(await returnsWatch.listReturns());
    for (const part of returnsWatch.splitMessage(returnsWatch.formatReport(found))) await bot.sendMessage(msg.chat.id, part);
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Не получилось: ${err.message}`);
  }
});

bot.onText(/^\/(возвраты_debug|returns_debug)(?:@\w+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    const text = JSON.stringify(await returnsWatch.debugSample(), null, 1);
    for (let i = 0; i < text.length; i += 3500) await bot.sendMessage(msg.chat.id, text.slice(i, i + 3500));
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Не получилось: ${err.message}`);
  }
});

// ===== Обращения в поддержку Ozon / «споры» (см. disputes.js) =====
// Раз в 2 дня с DISPUTES_HOUR (8:00 по Бали; catch-up раз в 5 мин) и по
// /споры_проверка: списано без компенсации (с 14-го дня; напоминание на 25-й),
// возвраты «Ищем товар» / долгий путь / «Не получена доставкой». Вопрос
// кнопками Да/Нет/Позже; по «Да» — тексты для склада и поддержки. Бот САМ
// обращение не подаёт и в Озон ничего не пишет.
const disputes = require('./disputes');
const DISPUTES_HOUR = Number(process.env.DISPUTES_HOUR) || 8;
let disputesRunning = false;

async function collectDisputeReport(state, today) {
  const notes = [];
  const writeoffs = [...(state.writeoffs || [])];
  try {
    const api = await disputes.fetchWriteoffsApi();
    for (const w of api.items) {
      if (!writeoffs.some((x) => x.article === w.article && x.date === w.date)) writeoffs.push(w);
    }
  } catch (err) { notes.push('Списания по API не прочитались'); }
  let returnCands = [];
  if (returnsWatch.isConfigured()) {
    try { returnCands = disputes.candidatesFromReturns(await returnsWatch.listReturns(), Date.now()); }
    catch (err) { notes.push('Возвраты не прочитались'); console.error('[disputes] возвраты:', err.message); }
  } else notes.push('Возвраты не проверены: нет ключей Ozon');
  return { report: disputes.buildReport({ ...state, writeoffs }, returnCands, today), notes };
}

async function sendShortReport(chatId, report, notes) {
  for (const part of disputes.splitMessage(disputes.formatShort(report, notes))) await bot.sendMessage(chatId, part);
}

async function checkDisputesPeriodic() {
  if (!myChatId || disputesRunning) return;
  const today = baliDateString();
  if (baliHour() < DISPUTES_HOUR) return;
  const state = disputes.getState();
  if (state.lastRunDate && disputes.daysSince(state.lastRunDate, today) < 2) return;
  if (state.lastErrorAt && Date.now() - state.lastErrorAt < 60 * 60 * 1000) return;
  disputesRunning = true;
  try {
    const { report, notes } = await collectDisputeReport(state, today);
    const fresh = disputes.pickNew(report.toDispute, state.sent || {});
    if (fresh.length) await sendShortReport(myChatId, { toDispute: fresh, soon: report.soon }, notes);
    disputes.patchState({ lastRunDate: today, sent: disputes.markSent(state.sent || {}, fresh), lastErrorAt: null });
  } catch (err) {
    console.error('[disputes] ошибка проверки:', err.message);
    disputes.patchState({ lastErrorAt: Date.now() });
    try { await bot.sendMessage(myChatId, `Не получилось проверить обращения в поддержку 😔 ${err.message}\nПовторю через час.`); } catch { /* ignore */ }
  } finally {
    disputesRunning = false;
  }
}

ozonCron('*/5 * * * *', checkDisputesPeriodic);

// По команде — вся картина сейчас; «уже сообщали» не трогает.
bot.onText(/^\/(споры_проверка|disputes_check)(?:@\w+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    const { report, notes } = await collectDisputeReport(disputes.getState(), baliDateString());
    await sendShortReport(msg.chat.id, report, notes);
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Не получилось: ${err.message}`);
  }
});

bot.onText(/^\/спор_подано(?:@\w+)?\s+([\s\S]+)$/i, async (msg, m) => {
  if (!isTrustedUser(msg.chat.id)) return;
  const r = disputes.addFiledClaims(disputes.getState(), m[1]);
  if (r.error) { await bot.sendMessage(msg.chat.id, r.error); return; }
  disputes.patchState({ filedClaims: r.filedClaims });
  await bot.sendMessage(msg.chat.id, `Запомнил заявки (${r.count} шт.) как поданные.`);
});

bot.on('callback_query', async (query) => {
  const data = query.data || '';
  if (!data.startsWith('dsp:')) return;
  const chatId = query.message?.chat.id;
  if (!chatId || !isTrustedUser(chatId)) { await bot.answerCallbackQuery(query.id); return; }
  const [, action, batchId] = data.split(':');
  try {
    const state = disputes.getState();
    const batch = (state.pending || {})[batchId];
    if (!batch) { await bot.answerCallbackQuery(query.id, { text: 'Список устарел, запустите /споры_проверка' }); return; }
    await bot.answerCallbackQuery(query.id);
    const pending = { ...state.pending };
    delete pending[batchId];
    if (action === 'yes') {
      disputes.patchState({ pending, sent: disputes.markSent(state.sent || {}, batch.items) });
      for (const m of disputes.approvalMessages(batch.items)) for (const part of disputes.splitMessage(m)) await bot.sendMessage(chatId, part);
    } else if (action === 'no') {
      disputes.patchState({ pending, sent: disputes.markSent(state.sent || {}, batch.items) });
      await bot.sendMessage(chatId, 'Хорошо, по этим больше не напоминаю (на 25-й день и при смене группы — напомню).');
    } else {
      const sent = { ...(state.sent || {}) };
      batch.items.forEach((c) => { delete sent[c.key]; });
      disputes.patchState({ pending, sent });
      await bot.sendMessage(chatId, 'Ок, спрошу снова при следующей проверке.');
    }
  } catch (err) {
    console.error('[disputes] callback:', err.message);
    try { await bot.sendMessage(chatId, `Не получилось: ${err.message}`); } catch { /* ignore */ }
  }
});

bot.onText(/^\/списание_добавить(?:@\w+)?\s+([\s\S]+)$/i, async (msg, m) => {
  if (!isTrustedUser(msg.chat.id)) return;
  const r = disputes.addWriteoff(disputes.getState(), m[1]);
  if (r.error) { await bot.sendMessage(msg.chat.id, r.error); return; }
  disputes.patchState({ writeoffs: r.writeoffs });
  await bot.sendMessage(msg.chat.id, `Добавил списание: ${r.added.article}, ${r.added.date}. Срок обращения — 30 дней.`);
});

bot.onText(/^\/списание_подано(?:@\w+)?\s+([\s\S]+)$/i, async (msg, m) => {
  if (!isTrustedUser(msg.chat.id)) return;
  const r = disputes.markFiled(disputes.getState(), m[1]);
  if (r.error) { await bot.sendMessage(msg.chat.id, r.error); return; }
  disputes.patchState({ writeoffs: r.writeoffs });
  await bot.sendMessage(msg.chat.id, `Отметил «подано» (${r.count} шт.) — в группе А больше не напоминаю.`);
});

bot.onText(/^\/списание_компенсация(?:@\w+)?\s+(.+)$/i, async (msg, m) => {
  if (!isTrustedUser(msg.chat.id)) return;
  const [article, ...rest] = m[1].split(/\s+/);
  const r = disputes.setCompensation(disputes.getState(), article, rest.join(' '));
  if (!r) { await bot.sendMessage(msg.chat.id, 'Не нашёл списание без компенсации с таким артикулом.'); return; }
  disputes.patchState({ writeoffs: r.writeoffs });
  await bot.sendMessage(msg.chat.id, `Отметил компенсацию (${r.count} шт.) — из списка убрал.`);
});

// ===== Воскресная авторассылка =====
// Каждое воскресенье в WEEKLY_ANNOUNCE_HOUR (по умолчанию 10:00) по Бали бот
// сам отправляет расписание на следующую неделю карточками (шапка + одно
// сообщение на эфир БЕЗ хоста, кнопки "I'll take it" / "Can't do it" — см.
// cardButtons.js: sendWeekCards, тот же формат, что у /next_week) в группу из
// VOLUNTEER_GROUP_ID. Пока переменная не задана — Елене в личку.
// В группу неполное расписание НЕ публикуется: если часть вкладок таблицы не
// загрузилась, рассылка откладывается (повтор через 30 минут), а Елена
// получает предупреждение в личку. Любые сбои и пустая неделя тоже
// приходят ей в личку — в группе бот никаких служебных сообщений не пишет.
// Тот же устойчивый "проверяем каждые 5 минут" паттерн, что и у изречения:
// не завязан на ровный тик именно в нужную минуту.
const WEEKLY_ANNOUNCE_RETRY_MS = 30 * 60 * 1000;
let weeklyAnnounceLastAttemptAt = 0;
let weeklyAnnounceWarnedDate = null;

function notifyElena(text) {
  if (!myChatId) return;
  bot.sendMessage(myChatId, text).catch((err) => console.error('[weekly-announce] не удалось написать Елене:', err.message));
}

// ВРЕМЕННО (разово), Елена 2.11: удалить из группы своё сообщение с напоминанием об
// обучении (id не был сохранён — ищется среди собственных сообщений бота) и прислать
// новое превью с исправленным текстом. Состояние — в /data/training.json (после
// завершения вызов ничего не делает; при рестарте посередине поиск продолжается).
// В большую группу ничего не отправляется — только удаляется своё сообщение.
if (myChatId) {
  training.runReissue(bot).catch((err) => {
    console.error('[training-reissue] ошибка:', err.message);
    reportProblem(bot, 'training-reissue', `Не получилось удалить/пересоздать напоминание об обучении: ${err.message}`, 0).catch(() => {});
  });
}

// Прямая воскресная авторассылка В ГРУППУ УДАЛЕНА (Елена, 2026-10-21): в группу
// без её подтверждения ничего не уходит. Вместо неё — расписание с превью
// «Елене в личку → кнопка/да/нет → группа»: cardButtons.js, weekSchedulerTick
// (воскресенье 09:00 превью Анонса, понедельник 09:00 превью напоминания,
// вторник 09:00 сообщение Елене). Ручной запуск превью — /announce.

// Проверка при старте, КУДА уйдёт воскресная рассылка: название группы и
// статус бота в ней пишутся в лог; если бот группу не видит (не добавлен /
// исключён) или писать в ней не может — Елене сразу в личку, а не в
// воскресенье в 10:00, когда рассылка уже упадёт.
(async () => {
  console.log('[weekly-announce] расписание недели ВКЛЮЧЕНО: воскресенье 09:00 превью Анонса, понедельник 09:00 превью напоминания, вторник 09:00 сообщение Елене (по Бали); в группу — только после её подтверждения');
  const groupId = process.env.VOLUNTEER_GROUP_ID;
  if (!groupId) {
    console.log('[weekly-announce] VOLUNTEER_GROUP_ID не задан — в группе по умолчанию WorldView Productions (-1001757671785)');
    return;
  }
  try {
    const me = await bot.getMe();
    const chat = await bot.getChat(groupId);
    const member = await bot.getChatMember(groupId, me.id);
    const cannotWrite = member.status === 'left' || member.status === 'kicked' || member.can_send_messages === false;
    console.log(`[weekly-announce] цель воскресной рассылки: группа "${chat.title}" (${chat.type}, id ${groupId}, форум с темами: ${chat.is_forum ? 'да' : 'нет'}), статус бота: ${member.status}${cannotWrite ? ' — ПИСАТЬ НЕЛЬЗЯ' : ''}`);
    if (cannotWrite) {
      notifyElena(`⚠️ Воскресная рассылка настроена на группу "${chat.title}", но бот там не может писать (статус: ${member.status}). Проверь права бота в группе.`);
    }
  } catch (err) {
    console.error('[weekly-announce] не удалось проверить группу рассылки:', err.message);
    notifyElena(`⚠️ Воскресная рассылка настроена на группу ${groupId}, но бот её не видит: ${err.message}. Проверь, что бот добавлен в группу и id верный.`);
  }
})();

// ===== Ежедневная diff-проверка хостов =====
// Раз в день (в 9:00 по Бали) сравнивает вкладки из daily-check-tabs.json с
// тем, что было при прошлой проверке (снимок на Railway Volume), и пишет
// Елене в личку ТОЛЬКО если что-то реально изменилось: у уже назначенного
// хоста эфир опустел, или в расписании появился эфир, которого вчера не
// было. Если изменений нет — тишина, никакого "всё ок" сообщения. /check
// эту логику не использует и продолжает отвечать всегда, по запросу.
async function runDiffCheck(chatId, { updateLastRunDate = false, announceNoChange = false } = {}) {
  const { text, failedTabs } = await runDailyHostDiffCheck(new Date(), { updateLastRunDate });

  if (text) {
    // Same HTML formatting as /check and /weekly (see handleReportCommand)
    // — this text can include an escaped-and-linked program name via the
    // appended buildCheckMessage recap, plus escaped host names elsewhere.
    for (const chunk of chunkMessage(text)) {
      await bot.sendMessage(chatId, chunk, { parse_mode: 'HTML' });
    }
  } else if (announceNoChange) {
    await bot.sendMessage(chatId, 'Изменений с прошлой проверки не найдено — тишина 🤫');
  }

  if (failedTabs.length > 0) {
    await bot.sendMessage(
      chatId,
      `⚠️ Не удалось загрузить данные из вкладок:\n${failedTabs.join('\n')}\n\nПроверка проведена по остальным вкладкам.`
    );
  }
}

// Ручной запуск вне расписания — всегда отвечает (даже "изменений нет"),
// чтобы можно было свериться с реальным результатом прямо сейчас. С
// updateLastRunDate: false — а report.js теперь (см. runDailyHostDiffCheck)
// пропускает запись снимка целиком при этом флаге, не только lastRunDate —
// поэтому чисто читает и сравнивает, не трогая сохранённый снимок для
// сравнения. Раньше запись снимка была безусловной, и ручной вызов здесь
// мог тихо стереть реальную предыдущую базу, из-за чего следующий плановый
// периодический тик сравнивал уже подменённую базу и ничего не находил.
// /autocheck — латинский алиас: Telegram подсвечивает синим (bot_command)
// только команды из [A-Za-z0-9_], кириллическая /автопроверка в меню
// оставалась серым текстом.
bot.onText(/^\/(автопроверка|autocheck)(?:@\S+)?$/, async (msg) => {
  try {
    await runDiffCheck(msg.chat.id, { updateLastRunDate: false, announceNoChange: true });
  } catch (err) {
    console.error('[host-diff] ошибка ручного запуска:', err.message);
    await bot.sendMessage(msg.chat.id, `Не получилось выполнить проверку 😔 ${err.message}`);
  }
});

// ===== Ассистенты по языкам (ACI | V Houses) =====
// Полностью отдельная, параллельная система от host-проверки выше — своя
// логика в assistance.js, специально НЕ переиспользует ничего
// host-специфичного (только чисто форматирующие утилиты report.js, для
// единого визуального стиля). Ручная команда, без периодического крона —
// если понадобится авто-уведомление по аналогии с фоновой diff-проверкой
// хостов, это отдельный следующий шаг.
async function execAssistenty(chatId) {
  try {
    await bot.sendMessage(chatId, 'Собираю проверку ассистентов по языкам (ACI | V Houses)... 📝 Секунду.');
    const { text } = await generateAssistanceReport();
    for (const chunk of chunkMessage(text)) {
      await bot.sendMessage(chatId, chunk, { parse_mode: 'HTML' });
    }
  } catch (err) {
    console.error('[assistance] ошибка формирования отчёта:', err.message);
    console.error(err.stack);
    await bot.sendMessage(chatId, `Не получилось собрать отчёт по ассистентам 😔 ${err.message}`);
  }
}

bot.onText(/^\/ассистенты(?:@\S+)?$/, (msg) => {
  execAssistenty(msg.chat.id);
});

// ===== Ассистенты по языкам, ACI | V Houses SERIES (gid 24119706) =====
// Полностью отдельная команда от /ассистенты выше — та смотрит на ДРУГУЮ
// физическую вкладку (gid 1153396063) с другим набором из 6 языков; эта
// смотрит на вкладку "ACI | V Houses SERIES" (блок "V Houses Weekly
// Community Meditation Watch Party", еженедельные эфиры по средам) с 7
// языками (включая GER) — своя логика в assistantsSeries.js. Не путать и
// не смешивать между собой. Ручная команда, без периодического крона.
//
// Кириллический алиас через якорный `^...$`, БЕЗ `\b` на конце — `\b` в JS
// не считает кириллицу "словом", из-за чего /следующая_неделя когда-то
// молча переставала матчиться (см. соответствующий фикс) — не повторяем
// ту же ошибку здесь.
async function execCheckAssistants(chatId) {
  try {
    await bot.sendMessage(chatId, 'Собираю проверку ассистентов по языкам (ACI | V Houses SERIES)... 📝 Секунду.');
    const { text } = await generateSeriesCheckReport();
    for (const chunk of chunkMessage(text)) {
      await bot.sendMessage(chatId, chunk, { parse_mode: 'HTML' });
    }
  } catch (err) {
    console.error('[assistants-series] ошибка формирования отчёта:', err.message);
    console.error(err.stack);
    await bot.sendMessage(chatId, `Не получилось собрать отчёт по ассистентам 😔 ${err.message}`);
  }
}

bot.onText(/^\/(check_assistants|чек_ассистенты)(?:@\S+)?$/, (msg) => {
  execCheckAssistants(msg.chat.id);
});

// ===== Мониторинг вкладки "2026 Programs" =====
// Полностью отдельная, самостоятельная фича — своя логика в
// programsWatch.js, специально не пересекается с host-tracking выше
// (MONITORED_TABS/tabs-config.json/daily-check-tabs.json не трогает,
// переиспользует из report.js только чисто генерические утилиты, как и
// assistance.js). Раз в сутки сверяет вкладку "2026 Programs" (мастер-
// список программ, ведёт Настя) со вчерашним снимком на Volume — если
// появились новые строки (новые программы), шлёт по одному сообщению на
// каждую; если нет — тишина, тот же принцип, что у остальных фоновых
// проверок. Тот же catch-up паттерн (poll раз в 5 минут — "уже наступил
// ли нужный час и проверяли ли мы уже сегодня"), что у воскресной
// авторассылки /weekly и ежедневного изречения, а не точный cron на
// минуту — единичный пропущенный тик не значит пропуск всего дня.
// Решение «нужны ли хосты на программу»: кнопки под «Table update», команды, суточный шаг
// (programNeeds.js, programRules.js). Только Елена.
const programNeeds = require('./programNeeds');
bot.on('callback_query', (query) => {
  if (String(query.data || '').startsWith('prg:')) programNeeds.onCallback(bot, query).catch((err) => console.error('[program-needs] callback:', err.message));
  if (String(query.data || '').startsWith('tab:')) programNeeds.onTabCallback(bot, query).catch((err) => console.error('[tabs-gate] callback:', err.message));
});
bot.onText(/^\/program_no(?:@\S+)?(?:\s+(.+?))?\s*$/i, (msg, m) => programNeeds.handleCommand(bot, msg, 'program_no', m && m[1]));
bot.onText(/^\/program_need(?:@\S+)?(?:\s+(.+?))?\s*$/i, (msg, m) => programNeeds.handleCommand(bot, msg, 'program_need', m && m[1]));
bot.onText(/^\/program_tab(?:@\S+)?(?:\s+(.+?))?\s*$/i, (msg, m) => programNeeds.handleCommand(bot, msg, 'program_tab', m && m[1]));
bot.onText(/^\/programs(?:@\S+)?\s*$/i, (msg) => programNeeds.handleCommand(bot, msg, 'programs'));
bot.onText(/^\/programs_scan(?:@\S+)?\s*$/i, (msg) => programNeeds.handleCommand(bot, msg, 'programs_scan'));
cron.schedule('*/5 * * * *', () => programNeeds.step(bot).catch((err) => console.error('[program-needs] шаг:', err.message)));
// Новые вкладки таблицы (раз в 3 часа): спросить Елену «нужны ли хосты?» — только про вкладки со свободными эфирами.
cron.schedule('*/5 * * * *', () => programNeeds.newTabsStep(bot).catch((err) => console.error('[tabs-gate] шаг:', err.message)));

const PROGRAMS_WATCH_HOUR = Number(process.env.PROGRAMS_WATCH_HOUR) || 9;

async function runProgramsWatchCheck(chatId, { announceNoChange = false } = {}) {
  const messages = await checkForNewPrograms();
  if (messages.length > 0) {
    for (const m of messages) {
      await bot.sendMessage(chatId, m.text, { parse_mode: 'HTML', ...(m.keyboard ? { reply_markup: m.keyboard } : {}) });
    }
  } else if (announceNoChange) {
    await bot.sendMessage(chatId, 'Новых программ с прошлой проверки не найдено — тишина 🤫');
  }
}

// Ручной запуск для проверки формата прямо сейчас — всегда отвечает, даже
// "новых нет", как /автопроверка у host-diff.
bot.onText(/^\/новые_программы(?:@\S+)?$/, async (msg) => {
  try {
    await runProgramsWatchCheck(msg.chat.id, { announceNoChange: true });
  } catch (err) {
    console.error('[programs-watch] ошибка ручного запуска:', err.message);
    await bot.sendMessage(msg.chat.id, `Не получилось проверить вкладку 2026 Programs 😔 ${err.message}`);
  }
});

async function checkAndRunProgramsWatch() {
  if (!myChatId) return;
  if (baliHour() < PROGRAMS_WATCH_HOUR) return;
  const today = baliDateString();
  if (getProgramsWatchLastRunDate() === today) return;
  try {
    await runProgramsWatchCheck(myChatId, { announceNoChange: false });
    markProgramsWatchChecked(today);
  } catch (err) {
    console.error('[programs-watch] ошибка суточной проверки:', err.message);
    // Silent failure used to be invisible (Table update stopped coming): now one line a day.
    if (programsWatchErrorDay !== today) {
      programsWatchErrorDay = today;
      notifyElena(`⚠️ Проверка вкладки «2026 Programs» (сообщения «Table update») не сработала: ${err.message}. Повторю через 5 минут; это сообщение — раз в сутки.`);
    }
  }
}
let programsWatchErrorDay = null;

cron.schedule('*/5 * * * *', checkAndRunProgramsWatch);

// ===== Мониторинг таблицы «Номенклатура» =====
// Отдельная фича (nomenclature.js): 2 раза в сутки (08:00 и 20:00 по Бали)
// сверяет штрих-коды/габариты/вес/документы по артикулам со снимком на
// Volume и шлёт Елене только новое. Тот же catch-up паттерн (poll раз в 5
// минут), что у остальных регулярных задач.
const NOMENCLATURE_SLOTS = [8, 20];
const NOMENCLATURE_RETRY_MS = 60 * 60 * 1000;

function nomenclatureRecipients() {
  const extra = String(process.env.NOMENCLATURE_EXTRA_CHAT_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set([...(myChatId ? [String(myChatId)] : []), ...extra])];
}

// chunkMessage режет только по пустым строкам; список артикулов — один
// абзац из сотен строк, поэтому дорезаем длинные куски по строкам (лимит
// Telegram 4096 символов).
function splitNomenclatureText(text, maxLen = 3500) {
  const out = [];
  for (const chunk of chunkMessage(text, maxLen)) {
    if (chunk.length <= maxLen) {
      out.push(chunk);
      continue;
    }
    let cur = '';
    for (const line of chunk.split('\n')) {
      const piece = line.length > maxLen ? line.slice(0, maxLen) : line;
      if (cur && cur.length + 1 + piece.length > maxLen) {
        out.push(cur);
        cur = piece;
      } else {
        cur = cur ? `${cur}\n${piece}` : piece;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

async function sendNomenclature(chatIds, text) {
  for (const chatId of chatIds) {
    for (const chunk of splitNomenclatureText(text)) {
      try {
        await bot.sendMessage(chatId, chunk, { disable_web_page_preview: true });
      } catch (err) {
        console.error('[nomenclature] не удалось отправить в', chatId, err.message);
      }
    }
  }
}

async function runNomenclatureCheck({ weekly = false } = {}) {
  const result = await nomenclature.runCheck({ save: true });
  const to = nomenclatureRecipients();
  for (const m of result.messages) await sendNomenclature(to, m);
  if (weekly && !result.firstRun) {
    const w = nomenclature.buildWeeklyMessage(result.items);
    if (w) await sendNomenclature(to, w);
    const long = nomenclature.buildLongMessage(result.items);
    if (long) await sendNomenclature(to, long);
  }
  return result;
}

async function checkAndRunNomenclature() {
  if (!myChatId) return;
  const hour = baliHour();
  const today = baliDateString();
  const due = NOMENCLATURE_SLOTS.filter((h) => hour >= h).pop();
  if (due === undefined) return;
  const slotKey = `${today}#${due}`;
  const state = nomenclature.readState();
  if (state.lastSlot === slotKey) return;
  if (state.lastErrorAt && Date.now() - state.lastErrorAt < NOMENCLATURE_RETRY_MS) return;

  // Понедельник утром — недельная сводка «чего не хватает»
  const baliDow = new Date(Date.now() + 8 * 3600 * 1000).getUTCDay();
  const weekly = baliDow === 1 && due === NOMENCLATURE_SLOTS[0] && state.lastWeeklyDate !== today;
  try {
    await runNomenclatureCheck({ weekly });
    nomenclature.patchState({
      lastSlot: slotKey,
      errorNotified: false,
      lastErrorAt: null,
      ...(weekly ? { lastWeeklyDate: today } : {}),
    });
  } catch (err) {
    console.error('[nomenclature] ошибка проверки:', err.message);
    const notify = !state.errorNotified;
    nomenclature.patchState({ lastErrorAt: Date.now(), errorNotified: true });
    if (notify) {
      await sendNomenclature(
        [String(myChatId)],
        `⚠️ Номенклатура: не получилось проверить таблицу — ${err.message}\nПовторю молча раз в час, напишу снова только когда заработает и сломается опять.`
      );
    }
  }
}

ozonCron('*/5 * * * *', checkAndRunNomenclature);

bot.onText(/^\/(номенклатура|nomenclature)(?:@\S+)?$/, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    const result = await runNomenclatureCheck();
    nomenclature.patchState({ errorNotified: false, lastErrorAt: null });
    if (result.firstRun) {
      await bot.sendMessage(msg.chat.id, `Снимок таблицы сохранён (${result.count} артикулов). Со следующей проверки буду писать только новое.`);
    } else if (!result.messages.length) {
      await bot.sendMessage(msg.chat.id, 'Номенклатура: нового с прошлой проверки нет 🤫');
    } else if (!nomenclatureRecipients().includes(String(msg.chat.id))) {
      for (const m of result.messages) await sendNomenclature([msg.chat.id], m);
    }
  } catch (err) {
    console.error('[nomenclature] ошибка ручной проверки:', err.message);
    await bot.sendMessage(msg.chat.id, `Не получилось проверить «Номенклатуру» 😔 ${err.message}`);
  }
});

// Текущий статус: сколько артикулов готово к созданию карточки и чего не
// хватает у остальных. Читает таблицу, снимок не трогает.
bot.onText(/^\/(номенклатура_готово|nomenclature_ready)(?:@\S+)?$/, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    const result = await nomenclature.runCheck({ save: false });
    await sendNomenclature([msg.chat.id], nomenclature.buildStatusMessage(result.items));
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Не получилось проверить «Номенклатуру» 😔 ${err.message}`);
  }
});

// Артикулы длиннее 50 символов (Озон их не принимает) — напоминание.
bot.onText(/^\/(номенклатура_длинные|nomenclature_long)(?:@\S+)?$/, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    const result = await nomenclature.runCheck({ save: false });
    await sendNomenclature([msg.chat.id], nomenclature.buildLongMessage(result.items) || 'Все артикулы не длиннее 50 символов ✅');
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Не получилось проверить «Номенклатуру» 😔 ${err.message}`);
  }
});

// Отладка: показывает diff со снимком, ничего не сохраняя и никому не рассылая.
bot.onText(/^\/(номенклатура_diff|nomenclature_diff)(?:@\S+)?$/, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    const result = await nomenclature.runCheck({ save: false });
    if (result.firstRun) {
      await bot.sendMessage(msg.chat.id, `Снимка ещё нет (в таблице ${result.count} артикулов) — первая проверка его создаст.`);
    } else if (!result.messages.length) {
      await bot.sendMessage(msg.chat.id, `Отличий от снимка нет (артикулов: ${result.count}).`);
    } else {
      await sendNomenclature([msg.chat.id], `🔧 Отладка, снимок НЕ обновлён:`);
      for (const m of result.messages) await sendNomenclature([msg.chat.id], m);
    }
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Ошибка: ${err.message}`);
  }
});

// ===== Мониторинг еды на складах Озона (FBO) =====
// Отдельная фича (fbo.js): раз в день в 08:00 по Бали читает остатки через
// Ozon Seller API (ключ только на чтение) и пишет Елене только если еды от
// 3 шт одного артикула на одном складе стало больше/появилось новое. Если
// новостей нет — молчит. Catch-up poll раз в 5 минут, как у остальных задач.
const FBO_HOUR = 8;
const FBO_RETRY_MS = 60 * 60 * 1000;

function fboRecipients() {
  const extra = String(process.env.FBO_EXTRA_CHAT_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set([...(myChatId ? [String(myChatId)] : []), ...extra])];
}

async function sendFbo(chatIds, text) {
  for (const chatId of chatIds) {
    for (const chunk of splitNomenclatureText(text)) {
      try {
        await bot.sendMessage(chatId, chunk, { disable_web_page_preview: true });
      } catch (err) {
        console.error('[fbo] не удалось отправить в', chatId, err.message);
      }
    }
  }
}

async function checkAndRunFbo() {
  if (!myChatId || !fbo.isConfigured()) return;
  if (baliHour() < FBO_HOUR) return;
  const today = baliDateString();
  const state = fbo.readState();
  if (state.lastDate === today) return;
  if (state.lastErrorAt && Date.now() - state.lastErrorAt < FBO_RETRY_MS) return;
  try {
    const { text } = await fbo.dailyMessage();
    if (text) await sendFbo(fboRecipients(), text);
    // Ежедневное «платное размещение через API» выключено, пока Елена не согласует
    // расписание «2 раза в неделю» (она просила не каждый день). Включение: FBO_PAID_API=1.
    if (process.env.FBO_PAID_API === '1') {
      try {
        const rows = fboPlacement.parseDaily(await fbo.fetchPlacementFile('by-products'));
        const prev = fbo.readState().paidAlerted || {};
        const paid = fboPlacement.buildPaidMessage(rows, prev, true);
        if (paid.text) await sendFbo(fboRecipients(), paid.text);
        fbo.patchState({ paidAlerted: paid.state });
      } catch (e) {
        console.error('[fbo] платное размещение через API:', e.message);
      }
    }
    fbo.patchState({ lastDate: today, errorNotified: false, lastErrorAt: null });
  } catch (err) {
    console.error('[fbo] ошибка проверки:', err.message);
    const notify = !state.errorNotified;
    fbo.patchState({ lastErrorAt: Date.now(), errorNotified: true });
    if (notify) {
      await sendFbo(
        [String(myChatId)],
        `⚠️ FBO: не получилось проверить остатки Озона — ${err.message}\nПовторю молча раз в час, напишу снова только когда заработает и сломается опять.`
      );
    }
  }
}

ozonCron('*/5 * * * *', checkAndRunFbo);

// ---- «Скоро станет платным» (платное размещение FBO) ----
// Два отчёта Озона через API (ключ только на чтение): по товарам (что платно сейчас,
// артикулы, объёмы) и по поставкам («дней до конца периода»). Сводка накопительная:
// всё, что станет платным в ближайшие 28 дней, + уже платное. Расписание вт и пт
// с 09:00 по Бали; по умолчанию ВЫКЛЮЧЕНО (включает Елена: /fbo_размещение_вкл).
const PLACEMENT_HOUR = 9;
const PLACEMENT_WINDOW_DAYS = Number(process.env.PLACEMENT_WINDOW_DAYS) || 28;

async function placementDigest() {
  const prodRows = fboPlacement.parseDaily(await fbo.fetchPlacementFile('by-products'));
  const supplyRows = require('./miniXlsx').readFirstSheet(await fbo.fetchPlacementFile('by-supplies'));
  const supplies = fboPlacement.parseSupplies(supplyRows);
  return fboPlacement.buildDigest({ prodRows, supplies, windowDays: PLACEMENT_WINDOW_DAYS });
}

async function checkAndRunPlacement() {
  if (!myChatId || !fbo.isConfigured()) return;
  const st = fbo.readState();
  if (!st.placementOn) return;
  const weekday = new Date(Date.now() + 8 * 3600 * 1000).getUTCDay();
  if (weekday !== 2 && weekday !== 5) return; // вторник, пятница
  if (baliHour() < PLACEMENT_HOUR) return;
  const today = baliDateString();
  if (st.placementLastDate === today) return;
  if (st.placementErrorAt && Date.now() - st.placementErrorAt < FBO_RETRY_MS) return;
  try {
    const { text } = await placementDigest();
    if (text) await sendFbo(fboRecipients(), text); // нечего сообщать — молчим
    fbo.patchState({ placementLastDate: today, placementErrorAt: null, placementErrNotified: false });
  } catch (err) {
    console.error('[fbo] платное размещение:', err.message);
    const notify = !st.placementErrNotified;
    fbo.patchState({ placementErrorAt: Date.now(), placementErrNotified: true });
    if (notify) {
      await sendFbo([String(myChatId)], `⚠️ Платное размещение: не получилось проверить — ${err.message}\nПовторю молча раз в час.`);
    }
  }
}
ozonCron('*/5 * * * *', checkAndRunPlacement);

// Тест/ручной запуск: показывает сообщение по текущим данным, расписание не трогает.
bot.onText(/^\/(?:fbo_размещение|fbo_placement)(?:@\S+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    await bot.sendMessage(msg.chat.id, 'Запрашиваю у Озона два отчёта… до двух минут');
    const { text } = await placementDigest();
    await sendFbo([msg.chat.id], text || `✅ В ближайшие ${PLACEMENT_WINDOW_DAYS} дн. ничего не станет платным, и платного размещения сейчас нет.`);
    await bot.sendMessage(msg.chat.id, `Автопроверка по вторникам и пятницам в 9:00 по Бали сейчас: ${fbo.readState().placementOn ? 'включена' : 'выключена'}.`);
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Ошибка: ${err.message}`);
  }
});

bot.onText(/^\/(?:fbo_размещение_вкл|fbo_placement_on)(?:@\S+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  fbo.patchState({ placementOn: true, placementErrorAt: null });
  await bot.sendMessage(msg.chat.id, '✅ Включила: буду проверять по вторникам и пятницам в 9:00 по Бали. Если нечего сообщать — промолчу.');
});

bot.onText(/^\/(?:fbo_размещение_выкл|fbo_placement_off)(?:@\S+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  fbo.patchState({ placementOn: false });
  await bot.sendMessage(msg.chat.id, 'Выключила автопроверку платного размещения.');
});

// Ручная проверка: полная картина «сейчас», снимок «уже сообщал» не трогает.
bot.onText(/^\/fbo(?:@\S+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    const { text } = await fbo.currentMessage();
    await sendFbo([msg.chat.id], text);
  } catch (err) {
    console.error('[fbo] ошибка ручной проверки:', err.message);
    await bot.sendMessage(msg.chat.id, `Не получилось проверить FBO 😔 ${err.message}`);
  }
});

// Разведка методов Озона (пустые запросы, ничего не меняют).
bot.onText(/^\/fbo_probe(?:@\S+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    await sendFbo([msg.chat.id], await fbo.probeMessage());
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Ошибка: ${err.message}`);
  }
});

// Отчёт о размещении напрямую из API Озона (без файла от Елены).
bot.onText(/^\/fbo_report(?:@\S+)?(?:\s+(by-products|by-supplies))?$/i, async (msg, m) => {
  if (!isTrustedUser(msg.chat.id)) return;
  const kind = (m && m[1]) || 'by-products';
  try {
    await bot.sendMessage(msg.chat.id, `Запрашиваю у Озона отчёт (${kind})… до минуты`);
    const buffer = await fbo.fetchPlacementFile(kind);
    const sheetRows = require('./miniXlsx').readFirstSheet(buffer);
    // Сначала всегда полный список колонок отчёта (диагностика), потом сводка.
    await sendFbo([msg.chat.id], `📋 Отчёт ${kind}\n${fboPlacement.describeReport(sheetRows)}`);
    try {
      let text;
      try {
        text = fboPlacement.buildSummary(fboPlacement.parseReport(buffer), fbo.isFood);
      } catch (e0) {
        text = fboPlacement.buildPaidMessage(fboPlacement.parseDailyRows(sheetRows)).text;
      }
      await sendFbo([msg.chat.id], text);
    } catch (e) {
      await sendFbo([msg.chat.id], `Сводку по этому отчёту пока не строю: ${e.message}`);
    }
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Ошибка: ${err.message}`);
  }
});

// Отладка: какой метод Озона ответил и что считается едой.
bot.onText(/^\/fbo_debug(?:@\S+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    await sendFbo([msg.chat.id], await fbo.debugMessage());
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Ошибка: ${err.message}`);
  }
});

// exec-обёртка для кнопки /menu (см. MENU_RUN_HANDLERS ниже) — та же логика,
// что у голой команды /маржа, просто без проверки isTrustedUser (кнопка уже
// выдана только доверенному чату через /menu).
async function execMarzha(chatId) {
  try {
    const { text } = await margin.currentMessage();
    await sendMargin([chatId], text);
  } catch (err) {
    await bot.sendMessage(chatId, `Не получилось проверить маржу 😔 ${err.message}`);
  }
}

// Отдельная фича (margin.js): правило Алины — еда с истекающей партией,
// которая не продаётся MARGIN_NO_SALES_DAYS (по умолчанию 30) дней, —
// бот сам (без запроса) шлёт Елене артикул + готовую цену при марже 8%;
// если и после этого MARGIN_STAGE2_DAYS (14) дней нет продаж — то же для
// 2%. Цену в Озоне ставит Елена сама (ключ только на чтение). Раз в день
// в MARGIN_HOUR по Бали, catch-up poll раз в 5 минут, как у остальных.
const MARGIN_HOUR = 8;
const MARGIN_RETRY_MS = 60 * 60 * 1000;

function marginRecipients() {
  const extra = String(process.env.MARGIN_EXTRA_CHAT_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set([...(myChatId ? [String(myChatId)] : []), ...extra])];
}

async function sendMargin(chatIds, text) {
  for (const chatId of chatIds) {
    for (const chunk of splitNomenclatureText(text)) {
      try {
        await bot.sendMessage(chatId, chunk, { disable_web_page_preview: true });
      } catch (err) {
        console.error('[margin] не удалось отправить в', chatId, err.message);
      }
    }
  }
}

async function checkAndRunMargin() {
  if (!myChatId || !margin.isConfigured()) return;
  if (baliHour() < MARGIN_HOUR) return;
  const today = baliDateString();
  const state = margin.readState();
  if (state.lastDate === today) return;
  if (state.lastErrorAt && Date.now() - state.lastErrorAt < MARGIN_RETRY_MS) return;
  try {
    const { text } = await margin.dailyMessage();
    if (text) await sendMargin(marginRecipients(), text);
    margin.patchState({ lastDate: today, errorNotified: false, lastErrorAt: null });
  } catch (err) {
    console.error('[margin] ошибка проверки:', err.message);
    const notify = !state.errorNotified;
    margin.patchState({ lastErrorAt: Date.now(), errorNotified: true });
    if (notify) {
      await sendMargin(
        [String(myChatId)],
        `⚠️ Маржа: не получилось проверить — ${err.message}\nПовторю молча раз в час, напишу снова только когда заработает и сломается опять.`
      );
    }
  }
}

ozonCron('*/5 * * * *', checkAndRunMargin);

// Ручная проверка: картина «сейчас» (не трогает каскад-состояние).
bot.onText(/^\/маржа(?:@\S+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    const { text } = await margin.currentMessage();
    await sendMargin([msg.chat.id], text);
  } catch (err) {
    console.error('[margin] ошибка ручной проверки:', err.message);
    await bot.sendMessage(msg.chat.id, `Не получилось проверить маржу 😔 ${err.message}`);
  }
});

// Отладка: какие кандидаты нашлись, что реально отдаёт Ozon по ценам/продажам.
bot.onText(/^\/маржа_debug(?:@\S+)?$/i, async (msg) => {
  if (!isTrustedUser(msg.chat.id)) return;
  try {
    await sendMargin([msg.chat.id], await margin.debugMessage());
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Ошибка: ${err.message}`);
  }
});

// Разведка масштаба перед согласованием порогов с Алиной: сколько
// артикулов (с остатком ФБО+ФБС) не продаётся N дней — не часть
// ежедневной рассылки, разовый счётчик. Без аргумента — 180 дней.
bot.onText(/^\/маржа_давно(?:@\S+)?(?:\s+(\d+))?$/i, async (msg, m) => {
  if (!isTrustedUser(msg.chat.id)) return;
  const days = m && m[1] ? Number(m[1]) : 180;
  try {
    await bot.sendMessage(msg.chat.id, `Считаю по всему каталогу за ${days} дней — это подольше, подожди…`);
    const { text } = await margin.notSellingMessage(days);
    await sendMargin([msg.chat.id], text);
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Ошибка: ${err.message}`);
  }
});

// Ручной разовый вопрос про один артикул: когда он реально последний раз
// продавался (не часть ежедневной рассылки). Аргумент — артикул целиком
// или кусок названия/артикула; если совпадений несколько — покажет список.
bot.onText(/^\/маржа_карточка(?:@\S+)?(?:\s+(.+))?$/i, async (msg, m) => {
  if (!isTrustedUser(msg.chat.id)) return;
  const query = (m && m[1] && m[1].trim()) || '';
  if (!query) {
    await bot.sendMessage(msg.chat.id, 'Напиши после команды артикул или кусок названия, например:\n/маржа_карточка 1КгБабаевскаяБелочкаПралине');
    return;
  }
  try {
    const { text } = await margin.lookupArticle(query);
    await sendMargin([msg.chat.id], text);
  } catch (err) {
    await bot.sendMessage(msg.chat.id, `Ошибка: ${err.message}`);
  }
});

// Было: once-per-day поллинг ("проверяем каждые 5 минут, наступило ли уже
// 9:00 по Бали и проверяли ли мы уже сегодня"). Теперь честный периодический
// cron на интервале HOST_DIFF_CHECK_INTERVAL_MINUTES (по умолчанию 180 —
// Elena сознательно выбрала раз в 3 часа вместо более частых 15/30/60:
// скорость уведомлений не критична для волонтёрского проекта, а втрое реже
// запросов к Google Sheets API — ощутимая разница в нагрузке) — сравнение
// снимков в runDailyHostDiffCheck (report.js) не изменилось, просто
// вызывается реже. Ретраи с backoff под 409/aborted уже жили в
// fetchTabEventsResilient (report.js) до этой фичи и не менялись — общие
// для /check, /weekly и этой diff-проверки. Никакой "уже проверяли сегодня"
// гейт больше не нужен — сам интервал cron'а и есть частота; "тихий режим"
// (ничего не присылать при отсутствии изменений) — по-прежнему внутри
// runDiffCheck/runDailyHostDiffCheck, тут не тронут.
const HOST_DIFF_CHECK_INTERVAL_MINUTES = Number(process.env.HOST_DIFF_CHECK_INTERVAL_MINUTES) || 180;

// Cron'овское поле минут — это 0-59, так что `*/N` там корректно работает
// только пока N < 60 (и делит 60 нацело, иначе шаг "подрежется" на границе
// часа). 180 (или любое кратное 60) в это поле не помещается вообще — сам
// node-cron/cron-parser такой шаг просто схлопнет к единственному
// совпадению "минута 0", и `*/180 * * * *` тихо стало бы означать "каждый
// час", а не "раз в 3 часа" — молча в 3 раза чаще, чем реально попросили.
// Поэтому кратные 60 переводим в поле часов (`0 */N часов * * *`), а не
// кратные — оставляем как раньше в поле минут.
function buildIntervalCronExpression(minutes) {
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `0 */${hours} * * *`;
  }
  return `*/${minutes} * * * *`;
}

async function runPeriodicHostDiffCheck() {
  try {
    await runDiffCheck(myChatId, { updateLastRunDate: true, announceNoChange: false });
  } catch (err) {
    console.error('[host-diff] ошибка периодической проверки:', err.message);
    const day = baliDateString();
    if (hostDiffErrorDay !== day) {
      hostDiffErrorDay = day;
      notifyElena(`⚠️ Проверка расписания на «Новый эфир» не сработала: ${err.message}. Повторю через 3 часа; это сообщение — раз в сутки.`);
    }
  }
}
let hostDiffErrorDay = null;

if (myChatId) {
  cron.schedule(buildIntervalCronExpression(HOST_DIFF_CHECK_INTERVAL_MINUTES), runPeriodicHostDiffCheck);
}

// Карточки анонса (cardButtons.js): когда хост реально вписан в таблицу —
// резерв/кнопки заменяются постоянной строкой "👤 Host / Хост: Имя". Тот же
// интервал, что у проверки хостов; без карточек, ждущих хоста, запросов к
// таблице не делает. Один прогон через 30 секунд после старта — чтобы после
// перезапуска не ждать до следующего тика.
async function runCardSheetSync() {
  try {
    await syncCardsWithSheet(bot);
  } catch (err) {
    console.error('[card-buttons] ошибка синхронизации карточек с таблицей:', err.message);
    reportProblem(bot, 'card-sync', `Не получилось сверить карточки Анонса с таблицей: ${err.message}. Повторю через 15 минут (эфиры, куда хост вписал себя в таблицу, пока не засчитываются).`, 3 * 60 * 60 * 1000).catch(() => {});
  }
}
// Каждые 15 минут, пока у живых Анонсов есть карточки без хоста в таблице: так
// «все эфиры закрыты» замечается и когда хост вписал себя в таблицу без кнопки.
cron.schedule('*/15 * * * *', runCardSheetSync);
setTimeout(runCardSheetSync, 30 * 1000);

// После смены списка хостов (host-candidates.json) — один раз при старте
// перерисовать уже висящие карточки (счётчик "N из M", строки "Не могут" /
// "Ещё не отметились"). Если ничего не изменилось — ничего не делает.
setTimeout(() => {
  refreshCardsAfterHostListChange(bot).catch((err) => console.error('[card-buttons] обновление карточек после смены списка хостов:', err.message));
}, 15 * 1000);

// Разовая правка 2026-11-01 (Елена): Дарья — активный хост, Анжелика — пауза до 15.11;
// затем сегодняшнее превью Анонса (2–8.11) отменяется и приходит новое (без Pramana).
setTimeout(async () => {
  try {
    await hostAdmin.rosterFixOnce(bot);
    const monday = new Date(Date.UTC(2026, 10, 2));
    await reissueAnnouncePreview(bot, { monday, once: 'announce-reissue-order-2026-11-01' });
    // 2026-11-02: Sanskrit (Christina Kasica) и Lam Rim (Timothy Lowenhaupt) — хосты нужны; затем
    // новое превью Анонса 2–8.11 со всеми свободными эфирами (старое превью отменяется).
    const seeded = await require('./programNeeds').seedProgramsOnce(bot);
    if (seeded && seeded.resolvedAll) await reissueAnnouncePreview(bot, { monday, once: 'announce-reissue-sanskrit-lamrim-2026-11-02' });
  } catch (err) {
    console.error('[roster-fix] ошибка:', err.message);
  }
}, 25 * 1000);

// Разовое (2026-11-16): воскресное превью Анонса на 16–22.11 не пришло. Бот сам присылает Елене, что он помнит про
// пропущенный слот, потом строку «вошло N эфиров, вкладки» и НОВОЕ превью Анонса (всегда, сколько бы эфиров ни было).
// Старые превью Анонса и понедельничного напоминания отменяются; в группу ничего без «да».
setTimeout(async () => {
  try {
    const monday = new Date(Date.UTC(2026, 10, 16));
    const once = 'announce-reissue-1116-2026-11-16';
    if (cardButtons.isOneShotDone(once)) return;
    // Состав хостов (Елена, 2026-11-16): Дарья (@Darya_Marchenko9) не хост; Анжелика вернулась (пауза кончилась
    // 15.11 09:00 сама), Евгений на паузе бессрочно; разовое исключение тегов от 9.11 больше не действует.
    const hs = require('./hostsStore').hosts;
    const gone = hs.remove('Darya_Marchenko9');
    if (myChatId) {
      await bot
        .sendMessage(Number(myChatId), `👥 Хосты для Анонса (активные, ${hs.tags().length}): ${hs.tags().join(' ')}${gone && gone.ok ? '\nДарья (@Darya_Marchenko9) убрана из хостов, как вы сказали.' : ''}`)
        .catch(() => {});
    }
    await cardButtons.announceDiagnostics(bot, monday, { onceKey: once });
    await reissueAnnouncePreview(bot, {
      monday,
      once,
      cancelReminders: true,
      markDone: true,
      before: () => cardButtons.announceSummaryNote(bot, monday),
    });
  } catch (err) {
    console.error('[announce-reissue-2026-11-16] ошибка:', err.message);
  }
}, 20 * 1000);

// Разовое (2026-11-16): отложенный Анонс 16–22.11 — в среду 18.11 в 09:00 по Бали новое превью (см. cardButtons.js).
cron.schedule('*/5 * * * *', () => {
  cardButtons.deferredAnnounceTick(bot).catch((err) => console.error('[deferred-announce]', err.message));
});

// Разовое (2026-11-30): проверка по просьбе Елены — что бот сам знает про хостов и про сообщения «Table update»
// (ничего не отправляется в группу). Дарья (@Darya_Marchenko9) не хост — если она в списке, убирается.
setTimeout(async () => {
  try {
    if (!myChatId || !cardButtons.claimOneShot('audit-hosts-programs-2026-11-30')) return;
    const hs = require('./hostsStore').hosts;
    const dasha = hs.entries().find((h) => String(h.username || h.tag || '').replace(/^@/, '').toLowerCase() === 'darya_marchenko9');
    const removed = dasha ? hs.remove('Darya_Marchenko9') : null;
    const all = hs.entries();
    const active = all.filter((h) => hs.statusOf(h) === 'active');
    const stamp = (ms) => (ms >= Date.UTC(2090, 0, 1) ? 'бессрочно' : new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10));
    const paused = all.filter((h) => hs.statusOf(h) === 'paused').map((h) => `${h.tag || h.username} (${h.pause ? `до ${stamp(h.pause.until)}` : 'пауза'})`);
    const hold = all.filter((h) => hs.statusOf(h) === 'hold').map((h) => h.tag || h.username);
    const lines = [
      '🔎 Проверка по вашей просьбе (30.11)',
      `1) Хосты: активных ${active.length}${paused.length ? `; на паузе: ${paused.join(', ')}` : '; на паузе: нет'}${hold.length ? `; на уточнении: ${hold.join(', ')}` : ''}. Дарья (@Darya_Marchenko9): ${dasha ? (removed && removed.ok ? 'была в списке — убрана' : 'была в списке, убрать не удалось') : 'в списке нет'}.`,
      `   Активные: ${active.map((h) => h.tag || h.username).join(' ')}`,
    ];
    try {
      const w = await programsWatchStatus();
      const rules = require('./programRules').read();
      lines.push(
        `2) «Table update»: последняя суточная проверка — ${w.lastRunDate || 'ни разу'}; в снимке строк ${w.snapshotRows == null ? '—' : w.snapshotRows}, на вкладке «2026 Programs» сейчас ${w.liveRows}; новых строк, о которых бот ещё не сообщил: ${w.fresh.length}${w.fresh.length ? ` — ${w.fresh.slice(0, 6).map((p) => `${p.name} (стр. ${p.sheetRow}, ${p.status === 'needed' ? 'хосты нужны' : p.status === 'excluded' ? 'исключена' : 'нужно спросить'})`).join('; ')}` : ''}. Решения: «нужны» ${rules.needed.length}, «не нужны» ${rules.excluded.length}, ждут ответа ${Object.keys(rules.pending).length}.`
      );
    } catch (err) {
      lines.push(`2) «Table update»: не удалось прочитать вкладку «2026 Programs»: ${err.message} — это и есть причина тишины.`);
    }
    lines.push(`3) «Новый эфир» (проверка раз в 3 часа): последний успешный запуск — ${getHostDiffLastRunDate() || 'ни разу'}.`);
    await bot.sendMessage(Number(myChatId), lines.join('\n'));
  } catch (err) {
    console.error('[audit-2026-11-30] ошибка:', err.message);
  }
}, 40 * 1000);

// Разовое (2026-11-22): воскресный Анонс на 23–29.11 нашёл 0 свободных эфиров — превью сообщения «все эфиры закрыты» для группы.
// Дальше то же самое делается каждое воскресенье само (cardButtons.js: createCoveredPreview).
setTimeout(() => {
  cardButtons
    .coveredPreviewNow(bot, new Date(Date.UTC(2026, 10, 23)), 'covered-preview-now-2026-11-23')
    .catch((err) => console.error('[covered-preview-now]', err.message));
}, 30 * 1000);

// «Бот не молчит в воскресенье»: через 30 минут после воскресного слота без превью — одна строка с причиной.
cron.schedule('*/5 * * * *', () => {
  cardButtons.announceWatchdog(bot).catch((err) => console.error('[announce-watchdog]', err.message));
});


// Одно напоминание хостам, не отметившимся под карточками, через 24 часа после
// Анонса (любого, отправленного ботом в группу: воскресная рассылка или
// вручную) — ответом на шапку Анонса. Подробности — cardButtons.js. Проверка
// раз в 5 минут (catch-up: пропущенный тик или рестарт не теряют напоминание,
// а метка "уже напомнили" ставится ДО отправки, так что повторов нет).
cron.schedule('*/5 * * * *', async () => {
  try {
    await weekSchedulerTick(bot);
  } catch (err) {
    console.error('[week-schedule] ошибка тика:', err.message);
  }
});
// Напоминание об обучении — СВОЁ расписание (раньше шло в хвосте тика Анонса и могло не дождаться: 9.11.2026
// превью в 14:00 по Бали не пришло). Не ждёт никого и не блокирует других.
cron.schedule('*/5 * * * *', () => {
  trainingTick();
});
// И один раз после старта: если бот был выключен/перезапускался в момент
// срабатывания (до 3 часов), то, что пропущено, делается сейчас — один раз.
setTimeout(() => {
  weekSchedulerTick(bot).catch((err) => console.error('[week-schedule] ошибка тика при старте:', err.message));
  trainingTick();
}, 45 * 1000);
// Разовое (2026-11-09): превью в 14:00 по Бали не пришло — прислать новое сейчас, уже в новом формате (с тегами).
setTimeout(() => {
  training
    .runNowOnce(bot, 'now-tags-2026-11-09', '🔄 Превью напоминания об обучении в 14:00 по Бали не пришло — причину исправила. Новый формат: сообщение 1 (текст и 5 тегов) и сообщение 2 (только остальные теги, ответом на сообщение 1). В группу ничего не уйдёт, пока вы не нажмёте «Отправить в группу».')
    .catch((err) => reportProblem(bot, 'training-now', `Превью напоминания об обучении не отправилось: ${err.message}`).catch(() => {}));
}, 75 * 1000);

// Понедельник 14:00 по Бали — напоминание об обучении «Хочу быть хостом» (отдельная
// функция, см. training.js; не затрагивает Анонс/напоминание/сводку/«за 24 часа»).
function trainingTick() {
  return training.tick(bot).catch((err) => reportProblem(bot, 'training-tick', `Напоминание об обучении не сработало: ${err.message}`).catch(() => {}));
}

// /yes, /no — ответ на превью (то же, что кнопки «Отправить» / «Не отправлять»);
// /announce [next|this|ГГГГ-ММ-ДД] — подготовить превью Анонса вручную (по
// умолчанию на следующую неделю). Только Елене в личке.
// Список хостов — в хранилище бота (hostsStore.js), не в коде: /hosts, /host_add
// @имя, /host_remove @имя (только Елене, в личке); см. hostAdmin.js.
bot.onText(/^\/hosts(?:@\S+)?(?:\s+(\S+))?\s*$/i, (msg, match) => hostAdmin.handleCommand(bot, msg, 'hosts', match && match[1]));
bot.onText(/^\/host_add(?:@\S+)?(?:\s+(.+?))?\s*$/i, (msg, match) => hostAdmin.handleCommand(bot, msg, 'host_add', match && match[1]));
bot.onText(/^\/host_remove(?:@\S+)?(?:\s+(.+?))?\s*$/i, (msg, match) => hostAdmin.handleCommand(bot, msg, 'host_remove', match && match[1]));
// Пауза хоста «до даты» (не тегается, не считается в «из N», не в сводках) и возврат.
bot.onText(/^\/host_pause(?:@\S+)?(?:\s+(.+?))?\s*$/i, (msg, match) => hostAdmin.handleCommand(bot, msg, 'host_pause', match && match[1]));
bot.onText(/^\/host_resume(?:@\S+)?(?:\s+(.+?))?\s*$/i, (msg, match) => hostAdmin.handleCommand(bot, msg, 'host_resume', match && match[1]));
// Вступление/выход участников группы → вопрос Елене (ничего не меняется без её ответа).
bot.on('chat_member', (update) => hostAdmin.onChatMember(bot, update).catch((err) => console.error('[hosts] chat_member:', err.message)));
bot.on('new_chat_members', (msg) => hostAdmin.onNewMembers(bot, msg).catch((err) => console.error('[hosts] new_chat_members:', err.message)));
bot.on('left_chat_member', (msg) => hostAdmin.onLeftMember(bot, msg).catch((err) => console.error('[hosts] left_chat_member:', err.message)));
// Любое сообщение: запомнить Telegram-ID / имя хоста и то, что человек писал боту.
bot.on('message', (msg) => {
  try {
    hostAdmin.noteMessage(msg);
  } catch (err) {
    console.error('[hosts] noteMessage:', err.message);
  }
});
// Раз в 5 минут: общий вопрос про вступивших + запасная проверка ухода хостов.
cron.schedule('*/5 * * * *', () => {
  hostAdmin.tick(bot).catch((err) => reportProblem(bot, 'hosts-tick', `Наблюдение за списком хостов не сработало: ${err.message}`).catch(() => {}));
});
// После старта: подхватить Telegram-ID хостов из сохранённых карточек.
setTimeout(() => {
  try {
    const n = cardButtons.learnHostIdsFromCards();
    console.log(`[hosts] Telegram-ID подхвачены из карточек: ${n}`);
  } catch (err) {
    console.error('[hosts] learnHostIdsFromCards:', err.message);
  }
}, 5 * 1000);

// /tuesday — вторничную сводку (кому писать + готовые тексты) показать СЕЙЧАС, по
// запросу; сама она приходит только во вторник в 09:00 по Бали. Только Елене в личке.
bot.onText(/^\/tuesday(?:@\S+)?\s*$/i, (msg) => {
  if (!myChatId || !msg.from || String(msg.from.id) !== String(myChatId) || msg.chat.type !== 'private') return;
  cardButtons.runTuesdayPreview(bot).catch((err) => reportProblem(bot, 'tuesday-manual', `Не получилось собрать вторничную сводку: ${err.message}`, 0).catch(() => {}));
});

// /urgent_test — срочное «осталось меньше 24 часов» для ближайшего свободного эфира в
// ТЕСТОВУЮ группу «Дебаты» (подтверждение там не нужно; в большую группу не идёт).
bot.onText(/^\/urgent_test(?:@\S+)?\s*$/i, (msg) => {
  if (!myChatId || !msg.from || String(msg.from.id) !== String(myChatId) || msg.chat.type !== 'private') return;
  cardButtons.runUrgentTest(bot).catch((err) => reportProblem(bot, 'urgent-test', `Тест срочного сообщения не удался: ${err.message}`, 0).catch(() => {}));
});

// /yes и /no достаются самому новому превью: обучение (training.js) или недельное.
bot.onText(/^\/yes(?:@\S+)?$/i, (msg) => {
  if (training.handleYesNo(bot, msg, 'yes', cardButtons.newestPendingAt())) return;
  handleWeekCommand(bot, msg, 'yes');
});
bot.onText(/^\/no(?:@\S+)?$/i, (msg) => {
  if (training.handleYesNo(bot, msg, 'no', cardButtons.newestPendingAt())) return;
  handleWeekCommand(bot, msg, 'no');
});
// Напоминание об обучении: /training_on|off, /training_auto_on|off, /training_link ссылка,
// /training_text, /training_now, /training_test (в «Дебаты»). Только Елене в личке.
// Ответ Елены «удалить» на сообщение бота об обучении в группе → бот удаляет это сообщение.
bot.on('message', (msg) => {
  if (!msg.reply_to_message || msg.chat.type === 'private') return;
  training.handleGroupReply(bot, msg).catch((err) => console.error('[training] удаление по ответу не удалось:', err.message));
});
bot.onText(/^\/training_(on|off|auto_on|auto_off|link|text|now|test|tags_set|tags)(?:@\S+)?(?:\s+(.+))?$/i, (msg, match) => {
  training.handleCommand(bot, msg, match[1].toLowerCase(), match[2]).catch((err) => reportProblem(bot, 'training-cmd', `Команда /training_${match[1]} не сработала: ${err.message}`, 0).catch(() => {}));
});
bot.onText(/^\/announce(?:@\S+)?(?:\s+(\S+))?\s*$/i, (msg, match) => handleWeekCommand(bot, msg, 'announce', match && match[1]));

// /remind_test — сразу отправить такое же напоминание в тестовую группу
// "Дебаты" по последнему Анонсу, отправленному туда ботом. Только для Elena
// (MY_CHAT_ID), из личного чата или из самой тестовой группы; из любого
// другого места молча игнорируется. Реальное 24-часовое напоминание по этому
// Анонсу от теста не отменяется.
const TEST_GROUP_CHAT_ID = Number(process.env.TEST_GROUP_CHAT_ID) || -5172293748;
const REMIND_TEST_REASONS = {
  'no-announce': 'В «Дебатах» нет Анонса, отправленного ботом после включения напоминаний — сначала отправь Анонс туда.',
  'no-free': 'Напоминание не нужно: свободных эфиров не осталось (все зарезервированы, взяты или уже начались).',
};
bot.onText(/^\/remind_test(?:@\S+)?$/, async (msg) => {
  if (!myChatId || String(msg.from?.id) !== String(myChatId)) return;
  if (msg.chat.type !== 'private' && msg.chat.id !== TEST_GROUP_CHAT_ID) return;
  try {
    const r = await sendReminderNow(bot, TEST_GROUP_CHAT_ID);
    if (!r.sent) {
      await bot.sendMessage(msg.chat.id, REMIND_TEST_REASONS[r.reason] || `Напоминание не отправлено (${r.reason}).`);
    } else if (msg.chat.type === 'private') {
      await bot.sendMessage(msg.chat.id, `✅ Тестовое напоминание отправлено в «Дебаты»: свободных эфиров ${r.n}, не отметились совсем ${r.tagged}.`);
    }
  } catch (err) {
    console.error('[remind-test] ошибка:', err.message);
    bot.sendMessage(msg.chat.id, `Не получилось отправить тестовое напоминание 😔 ${err.message}`).catch(() => {});
  }
});

// ===== Изречения =====
async function sendVerseImage(chatId, verseNumber) {
  const buffer = await generateVerseImageBuffer(verseNumber);
  // send_photo (не send_document/send_sticker) — Telegram сожмёт PNG в JPEG
  // и зальёт прозрачные углы белым, это осознанный компромисс: зато фото
  // открывается на весь экран с приближением текста и без рамки файла.
  await bot.sendPhoto(
    chatId,
    buffer,
    {},
    { filename: `verse-${verseNumber}.png`, contentType: 'image/png' }
  );
}

// Ручная проверка вне расписания — присылает текущее следующее изречение,
// прогресс при этом не сдвигает (сдвигает только ежедневная авто-отправка).
async function execVerse(chatId) {
  const next = getNextVerseNumber();

  if (next === null) {
    await bot.sendMessage(chatId, 'Изречения закончились — добавьте новые в verses.json 🙏');
    return;
  }

  try {
    await bot.sendMessage(chatId, `Готовлю изречение №${next}... 🖼️`);
    await sendVerseImage(chatId, next);
  } catch (err) {
    console.error('Ошибка генерации изречения:', err.message);
    await bot.sendMessage(chatId, `Не получилось сгенерировать изречение 😔 ${err.message}`);
  }
}

bot.onText(/\/verse\b/, (msg) => {
  execVerse(msg.chat.id);
});

// Показывает текущий прогресс — быстрая проверка "растёт ли счётчик", не
// дожидаясь следующего утра, чтобы поймать регресс сразу, а не через дни.
async function execProgress(chatId) {
  const lastSent = getLastSent();
  const lastSentDate = getLastSentDate() || '— (ещё не отправляли по расписанию)';
  const next = getNextVerseNumber();
  const nextLabel = next === null ? 'изречения закончились' : `№${next} (всего в базе: ${getVerseCount()})`;
  await bot.sendMessage(
    chatId,
    `📊 Прогресс изречений\nПоследнее отправленное: №${lastSent}\nДата последней авто-отправки (Бали): ${lastSentDate}\nСледующее к отправке: ${nextLabel}`
  );
}

bot.onText(/^\/прогресс(?:@\S+)?$/, (msg) => {
  execProgress(msg.chat.id);
});

// Ежедневная отправка следующего изречения. Вместо точного выстрела cron'ом
// ровно в 6:00 (одиночный пропущенный тик — например, из-за рестарта
// контейнера в нужную минуту — раньше означал пропуск всего дня) — проверка
// каждые 5 минут: "уже наступило ли 6:00 по Бали и отправляли ли мы сегодня".
// Если тик пропущен, следующая проверка через 5 минут сама досылает изречение.
async function checkAndSendDailyVerse() {
  const today = baliDateString();
  if (getLastSentDate() === today) return; // сегодня уже отправляли
  if (baliHour() < 6) return; // ещё не наступило 6:00 по Бали

  const next = getNextVerseNumber();
  if (next === null) return; // изречения в verses.json закончились — ничего не отправляем

  try {
    await sendVerseImage(myChatId, next);
    setLastSent(next, today);
  } catch (err) {
    console.error('Ошибка ежедневной отправки изречения:', err.message);
  }
}

if (myChatId) {
  cron.schedule('*/5 * * * *', checkAndSendDailyVerse);
}

// Проверка каждую минуту: если до начала какой-то передачи осталось 19-20
// минут (МСК) и напоминание по ней ещё не отправлялось — шлём. checkReminders
// сам помечает найденные записи reminderSent и сохраняет на диск, так что
// повторный тик крона в ту же минуту (или в течение следующей) не пришлёт то
// же самое напоминание второй раз. Один и тот же текст уходит и лично
// Elena (MY_CHAT_ID), и во все группы из BROADCAST_GROUP_IDS — дополнительной
// проверки перед рассылкой не нужно: validate.js уже не даёт неполным
// записям (без обязательного при наличии zoomLink zoomCode) попасть в
// расписание через /добавить.
const broadcastGroupIds = getBroadcastGroupIds();
if (broadcastGroupIds.size === 0) {
  console.log('BROADCAST_GROUP_IDS не задан — рассылка напоминаний в группы отключена, личное напоминание не затронуто.');
}

if (myChatId || broadcastGroupIds.size > 0) {
  cron.schedule('* * * * *', async () => {
    try {
      const due = checkReminders();
      for (const record of due) {
        const text = formatReminderMessage(record);

        if (myChatId) {
          await bot.sendMessage(myChatId, text);
        }

        for (const groupId of broadcastGroupIds) {
          try {
            await bot.sendMessage(groupId, text);
          } catch (err) {
            console.error(`[reminders] не удалось отправить напоминание в группу ${groupId}:`, err.message);
          }
        }
      }
    } catch (err) {
      console.error('[reminders] ошибка проверки напоминаний:', err.message);
    }
  });
}

// ===== Ежедневный трекер практик и проектов (/pro) =====
// Список пунктов — в proekty/items.js, чтобы добавлять новые не трогая
// остальной код. Данные — /data/proekty.json на volume, ключ дня — дата по
// Бали (та же baliDateString, что использует /verse), сбрасывается сам
// собой каждый новый день.
async function execPro(chatId) {
  if (!isTrustedUser(chatId)) return;

  const dateKey = baliDateString();
  const day = getProDay(dateKey);
  const { text, reply_markup } = buildProMessage(day);

  await bot.sendMessage(chatId, text, { reply_markup });
}

bot.onText(/^\/pro(?:@\S+)?$/, (msg) => {
  execPro(msg.chat.id);
});

// ===== Задачи и встречи по проектам в свободной форме (/задача, /задачи) =====
// Elena диктует голосом через клавиатуру iPhone одной строкой в формате
// "Название проекта: текст задачи" — обычным текстовым сообщением, без
// команды. Список проектов — тот же, что в proekty/items.js (секция "Мои
// проекты"), см. zadachi/items-parser.js. Данные — /data/zadachi.json на
// volume, дата/время — в МСК (как и в /добавить).
async function execZadachaUsage(chatId) {
  if (!isTrustedUser(chatId)) return;

  const projectsList = ZAD_PROJECTS.map((p) => `• ${p.label}`).join('\n');
  await bot.sendMessage(
    chatId,
    '📝 Как добавить задачу или встречу\n\n' +
      'Напиши сообщением (можно продиктовать голосом через клавиатуру) в формате:\n' +
      'Название проекта: текст задачи\n\n' +
      'Например:\n' +
      '«Афиша: встреча с Оксаной завтра в 15:00 по Бали»\n' +
      '«Прямые передачи: доделать проверку дубликатов»\n' +
      '«Хосты WVP: написать Тимоти про замену на четверг»\n\n' +
      'Проекты, которые я понимаю:\n' +
      `${projectsList}\n\n` +
      'Посмотреть список задач — /задачи'
  );
}

bot.onText(/^\/задача(?:@\S+)?$/, (msg) => {
  execZadachaUsage(msg.chat.id);
});

async function execZadachi(chatId) {
  if (!isTrustedUser(chatId)) return;

  const { text, reply_markup } = buildTasksListMessage(getOpenTasks());
  await bot.sendMessage(chatId, text, { reply_markup });
}

bot.onText(/^\/задачи(?:@\S+)?$/, (msg) => {
  execZadachi(msg.chat.id);
});

// Возвращает true, только если сообщение реально обработано здесь (задача
// сохранена, либо явная ошибка API/записи уже показана пользователю) — и
// цепочка в bot.on('message', ...) дальше не идёт. Если формат похож, но
// Claude не уверен, к какому проекту это относится (matched: false) —
// возвращаем false: сообщение не наше, пусть идёт дальше как обычно (в
// парсер напоминаний/эхо), а не проглатывается молча.
async function handleTaskMessage(chatId, text) {
  if (!looksLikeTaskMessage(text)) return false;
  if (!isTrustedUser(chatId)) return false;
  if (!zadachiConfigured) return false;

  try {
    const result = await parseTaskMessage(text);
    if (!result.matched) return false;

    const record = addTask(result);
    await bot.sendMessage(chatId, buildTaskAddedText(record));
    return true;
  } catch (err) {
    console.error('[zadachi] ошибка распознавания/сохранения задачи:', err.message);
    await bot.sendMessage(chatId, 'Не получилось разобрать и сохранить задачу 😔 Попробуй ещё раз.');
    return true;
  }
}

bot.on('callback_query', async (query) => {
  const data = query.data || '';
  if (data !== ZAD_NOOP_CALLBACK && !data.startsWith(ZAD_DONE_PREFIX)) return;

  const chatId = query.message.chat.id;

  if (data === ZAD_NOOP_CALLBACK) {
    await bot.answerCallbackQuery(query.id);
    return;
  }

  if (!isTrustedUser(chatId)) {
    await bot.answerCallbackQuery(query.id, { text: 'Команда недоступна' });
    return;
  }

  const id = data.slice(ZAD_DONE_PREFIX.length);

  try {
    const record = markDone(id);
    if (!record) {
      await bot.answerCallbackQuery(query.id, { text: 'Задача уже не найдена' });
      return;
    }

    const { text, reply_markup } = buildTasksListMessage(getOpenTasks());
    await bot.editMessageText(text, {
      chat_id: chatId,
      message_id: query.message.message_id,
      reply_markup,
    });
    await bot.answerCallbackQuery(query.id, { text: 'Готово!' });
  } catch (err) {
    console.error('[zadachi] ошибка сохранения:', err.message);
    await bot.answerCallbackQuery(query.id, { text: 'Ошибка сохранения' });
  }
});

// ===== Прямые передачи курсов "Пять домов" =====
async function execDobavit(chatId, rawText) {
  if (!isTrustedUser(chatId)) {
    await bot.sendMessage(chatId, 'Эта команда доступна только организаторам.');
    return;
  }

  if (!rawText) {
    await bot.sendMessage(
      chatId,
      'Использование: /добавить <текст сообщения от учителя>\nили ответь командой /добавить на сообщение с текстом.'
    );
    return;
  }

  try {
    await bot.sendMessage(chatId, 'Распознаю текст... 🧠');

    const entries = await extractPeredachi(rawText);
    if (entries.length === 0) {
      await bot.sendMessage(chatId, 'Не нашёл в тексте информации о передачах. Проверь текст или добавь вручную.');
      return;
    }

    // Внутренние ссылки вида https://t.me/c/<id>/<номер> не открываются у тех,
    // кто не состоит в группе — подменяем на пригласительную по таблице
    // соответствий (/группы), если для этого id она известна.
    let replacedLinksCount = 0;
    const resolvedEntries = entries.map((entry) => {
      const invite = resolveInviteLink(entry.groupLink);
      if (!invite) return entry;
      replacedLinksCount += 1;
      return { ...entry, groupLink: invite };
    });

    const validEntries = [];
    const invalidEntries = [];
    for (const entry of resolvedEntries) {
      const { valid, missing } = validateEntry(entry);
      if (valid) {
        validEntries.push(entry);
      } else {
        invalidEntries.push({ entry, missing });
      }
    }

    const describe = (r) => {
      const kursLabel = r.postfix ? `${r.kurs} (${r.postfix})` : r.kurs || '?';
      const dateLabel = r.dateISO || 'дата неизвестна';
      const timeLabel = r.timeMSK ? `, ${r.timeMSK} МСК` : '';
      return `• Курс ${kursLabel} — ${dateLabel}${timeLabel}`;
    };

    const blocks = [];

    if (validEntries.length > 0) {
      const { added, updated, skipped, rescheduled } = addRecords(validEntries, rawText);

      if (added.length > 0) {
        blocks.push(`✅ Добавлено новых: ${added.length}\n${added.map(describe).join('\n')}`);
      }
      if (updated.length > 0) {
        blocks.push(`🔄 Обновлено (дополнены данными): ${updated.length}\n${updated.map(describe).join('\n')}`);
      }
      if (skipped.length > 0) {
        blocks.push(`✅ Уже было в расписании: ${skipped.length}\n${skipped.map(describe).join('\n')}`);
      }
      if (rescheduled.length > 0) {
        const lines = rescheduled.map((r) => {
          const kursLabel = r.merged.postfix ? `${r.merged.kurs} (${r.merged.postfix})` : r.merged.kurs || '?';
          return `• Курс ${kursLabel} — ${r.merged.dateISO}: было ${r.oldTime} → стало ${r.newTime}`;
        });
        blocks.push(`🔄 Изменено время: ${rescheduled.length}\n${lines.join('\n')}`);
      }
    }

    if (invalidEntries.length > 0) {
      const lines = invalidEntries.map(
        ({ entry, missing }) => `— ${describeEntry(entry)} — не хватает: ${missing.join(' / ')}`
      );
      blocks.push(
        `⚠️ Не удалось сохранить (не хватает данных):\n${lines.join('\n')}\n\nДополни текст этой информацией и отправь через /добавить ещё раз.`
      );
    }

    if (replacedLinksCount > 0) {
      blocks.push(`🔄 Автоматически заменено ссылок на пригласительные: ${replacedLinksCount}`);
    }

    await bot.sendMessage(chatId, blocks.join('\n\n') || 'Ничего не изменилось.');
  } catch (err) {
    console.error('[peredachi] ошибка распознавания/сохранения:', err.message);
    await bot.sendMessage(
      chatId,
      'Не смог распознать 😔 Попробуй переслать текст ещё раз или добавь вручную командой /добавить_вручную.'
    );
  }
}

bot.onText(/^\/добавить(?:@\S+)?(?:\s+([\s\S]+))?$/, (msg, match) => {
  const argText = match[1] ? match[1].trim() : '';
  const replyText = msg.reply_to_message?.text || msg.reply_to_message?.caption || '';
  execDobavit(msg.chat.id, argText || replyText);
});

// ===== Мониторинг групп на анонсы передач =====
// Слушает новые текстовые сообщения только в группах из WATCHED_GROUP_IDS
// (требует отключённый Privacy Mode в каждой такой группе — иначе Telegram
// не доставляет боту чужие сообщения вообще). Для каждого сообщения сначала
// дешёвая эвристика (looksLikeAnnouncement, без API) — если совсем не похоже
// на анонс, выходим без единого вызова Anthropic. Если похоже — тот же
// extractPeredachi, что и /добавить, и та же проверка на дубли (isSameEvent
// по kurs+dateISO+timeMSK). НИЧЕГО не пишется в /data/peredachi.json отсюда:
// это только уведомление Elena, запись создаётся исключительно через её
// собственный /добавить после того, как она посмотрит на распознанное.
const watchedGroupIds = getWatchedGroupIds();

if (watchedGroupIds.size === 0) {
  console.warn('WATCHED_GROUP_IDS не задан — мониторинг групп на анонсы передач отключён.');
}

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  if (!watchedGroupIds.has(String(chatId))) return;

  const text = msg.text || msg.caption || '';
  if (!looksLikeAnnouncement(text)) return;

  if (!myChatId) return;

  try {
    const entries = await extractPeredachi(text);
    if (entries.length === 0) return;

    const existing = readPeredachi();
    const groupTitle = msg.chat.title || String(chatId);
    const excerpt = text.length > 300 ? `${text.slice(0, 300)}…` : text;

    for (const entry of entries) {
      const normalized = {
        kurs: entry.kurs || '',
        postfix: entry.postfix || '',
        teacher: entry.teacher || '',
        dateISO: entry.dateISO || '',
        timeMSK: entry.timeMSK || '',
        zanyatie: entry.zanyatie || '',
        zoomLink: entry.zoomLink || '',
        zoomCode: entry.zoomCode || '',
        groupLink: entry.groupLink || '',
      };

      // Тот же критерий дубля, что использует /добавить при сохранении —
      // совпадение kurs+dateISO+timeMSK с уже существующей записью.
      const isDuplicate = existing.some((r) => isSameEvent(r, normalized));
      if (isDuplicate) continue;

      const kursLabel = normalized.postfix ? `${normalized.kurs} (${normalized.postfix})` : normalized.kurs || 'не определён';
      const dateLabel = normalized.dateISO || 'не определена';
      const timeLabel = normalized.timeMSK ? `${normalized.timeMSK} МСК` : 'не определено';
      const hasLink = normalized.zoomLink.trim() || normalized.groupLink.trim();
      const missingZoomCode = normalized.zoomLink.trim() && !normalized.zoomCode.trim();

      // Отсутствие ссылки/кода не должно блокировать само уведомление — Elena
      // всё равно должна узнать про новую передачу, просто с явной пометкой,
      // что нужно уточнить отдельно.
      const notifyLines = [
        `🔔 Похоже на новую передачу (группа: ${groupTitle})`,
        '',
        'Распознано:',
        `Курс: ${kursLabel}`,
        `Дата: ${dateLabel}, Время: ${timeLabel}`,
      ];
      if (!hasLink) {
        notifyLines.push('⚠️ Ссылки не найдено — уточни у автора, где искать Zoom (часто "ссылка будет в этом же чате")');
      }
      if (missingZoomCode) {
        notifyLines.push('⚠️ нет кода Zoom');
      }
      notifyLines.push('', 'Исходный текст:', excerpt, '', 'Чтобы добавить в расписание, перешли этот текст через /добавить.');

      const notifyText = notifyLines.join('\n');

      await bot.sendMessage(myChatId, notifyText);
    }
  } catch (err) {
    console.error('[group-watch] ошибка распознавания анонса:', err.message);
  }
});

async function execKursy(chatId) {
  try {
    const all = readPeredachi();
    // /курсы больше не сокращает список (см. историю), поэтому с реальным
    // объёмом данных легко перевалить за лимит Telegram в 4096 символов —
    // chunkMessage режет только по границам "параграфов" (\n\n), а каждый
    // блок записи/заголовок сам по себе уже сбалансирован по Markdown после
    // экранирования, так что разрезание не может порвать какой-то *…*/_…_
    // посередине.
    for (const chunk of chunkMessage(formatKursOverview(all))) {
      await bot.sendMessage(chatId, chunk, { parse_mode: 'Markdown' });
    }
  } catch (err) {
    console.error('[peredachi] ошибка формирования списка курсов:', err.message);
    console.error(err.stack);
    await bot.sendMessage(chatId, 'Не получилось получить список передач 😔');
  }
}

bot.onText(/^\/курсы(?:@\S+)?$/, (msg) => {
  execKursy(msg.chat.id);
});

async function execKursDetail(chatId, kursNumber) {
  try {
    const all = readPeredachi();
    for (const chunk of chunkMessage(formatKursDetail(all, kursNumber))) {
      await bot.sendMessage(chatId, chunk, { parse_mode: 'Markdown' });
    }
  } catch (err) {
    console.error('[peredachi] ошибка формирования списка по курсу:', err.message);
    console.error(err.stack);
    await bot.sendMessage(chatId, 'Не получилось получить список передач 😔');
  }
}

bot.onText(/^\/курс([1-6])(?:@\S+)?$/, (msg, match) => {
  execKursDetail(msg.chat.id, match[1]);
});

async function execMeditacii(chatId) {
  try {
    const all = readPeredachi();
    for (const chunk of chunkMessage(formatMeditations(all))) {
      await bot.sendMessage(chatId, chunk, { parse_mode: 'Markdown' });
    }
  } catch (err) {
    console.error('[peredachi] ошибка формирования списка медитаций:', err.message);
    console.error(err.stack);
    await bot.sendMessage(chatId, 'Не получилось получить список медитаций 😔');
  }
}

bot.onText(/^\/медитаци[яи](?:@\S+)?$/, (msg) => {
  execMeditacii(msg.chat.id);
});

// /ближайший <курс> — не список (как /курс1...курс6), а ровно одна, самая
// ближайшая по времени запись, полным форматом. <курс> — номер 1-6 или
// "медитация".
async function execBlizhaishiy(chatId, kursArg) {
  if (!kursArg) {
    await bot.sendMessage(chatId, 'Использование: /ближайший <курс>\nНапример: /ближайший 6 или /ближайший медитация');
    return;
  }

  try {
    const all = readPeredachi();
    for (const chunk of chunkMessage(formatNearest(all, kursArg))) {
      await bot.sendMessage(chatId, chunk, { parse_mode: 'Markdown' });
    }
  } catch (err) {
    console.error('[peredachi] ошибка формирования ближайшей передачи:', err.message);
    console.error(err.stack);
    await bot.sendMessage(chatId, 'Не получилось получить ближайшую передачу 😔');
  }
}

bot.onText(/^\/ближайший(?:@\S+)?(?:\s+(\S+))?$/, (msg, match) => {
  execBlizhaishiy(msg.chat.id, match[1] ? match[1].trim() : '');
});

// ДД.ММ -> {day, month} или null, если формат неверный.
function parseDDMM(token) {
  const match = /^(\d{1,2})\.(\d{1,2})$/.exec(String(token || '').trim());
  if (!match) return null;
  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { day, month };
}

// Собирает и проверяет реальную календарную дату для конкретного года —
// отсекает несуществующие даты вроде 31.02 (через UTC round-trip: если
// day/month "переполнились" при сборке, Date.UTC их нормализует, и сверка
// с исходными значениями не совпадёт).
function buildDateISO(year, month, day) {
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// /дата <ДД.ММ> — год подбирается автоматически: если день.месяц ещё не
// прошёл в этом году (по МСК) — текущий год, иначе — следующий.
function resolveDateArg(token, todayISO) {
  const parsed = parseDDMM(token);
  if (!parsed) return null;

  const currentYear = Number(todayISO.slice(0, 4));
  const thisYear = buildDateISO(currentYear, parsed.month, parsed.day);
  if (thisYear && thisYear >= todayISO) return thisYear;

  const nextYear = buildDateISO(currentYear + 1, parsed.month, parsed.day);
  if (nextYear) return nextYear;

  return thisYear; // редкий край (29 февраля, невисокосный ни в этом, ни в следующем) — вернём валидный, если он вообще был
}

// Доступна всем, как /курсы и /медитации — показывает все записи (курсы и
// медитации вместе) на конкретную дату, независимо от курса.
async function execData(chatId, dateArg) {
  const usage = 'Используй формат: /дата 27.08';

  const { dateISO: todayISO } = getNowMsk();
  const resolvedDateISO = dateArg ? resolveDateArg(dateArg, todayISO) : null;

  if (!resolvedDateISO) {
    await bot.sendMessage(chatId, usage);
    return;
  }

  try {
    const all = readPeredachi();
    for (const chunk of chunkMessage(formatByDate(all, resolvedDateISO))) {
      await bot.sendMessage(chatId, chunk, { parse_mode: 'Markdown' });
    }
  } catch (err) {
    console.error('[peredachi] ошибка формирования списка на дату:', err.message);
    console.error(err.stack);
    await bot.sendMessage(chatId, 'Не получилось получить список передач 😔');
  }
}

bot.onText(/^\/дата(?:@\S+)?(?:\s+(\S+))?$/, (msg, match) => {
  execData(msg.chat.id, match[1] ? match[1].trim() : '');
});

// Разовая/повторная проверка volume на задвоенные передачи (одинаковые
// kurs+dateISO+timeMSK). Однозначные дубли (без конфликтующих полей)
// схлопываются автоматически в более полную версию; там, где записи
// конфликтуют — например, разные zoomLink — ничего не удаляется, обе версии
// просто показываются, чтобы решение принял человек.
async function execDubli(chatId) {
  if (!isTrustedUser(chatId)) {
    await bot.sendMessage(chatId, 'Эта команда доступна только организаторам.');
    return;
  }

  try {
    const all = readPeredachi();
    const { autoResolved, ambiguous } = analyzeDuplicates(all);

    if (autoResolved.length === 0 && ambiguous.length === 0) {
      await bot.sendMessage(chatId, 'Дублей не найдено 👍');
      return;
    }

    if (autoResolved.length > 0) {
      const removeIds = new Set(autoResolved.flatMap((g) => g.remove.map((r) => r.id)));
      const keepById = new Map(autoResolved.map((g) => [g.keep.id, g.keep]));
      const next = all.filter((r) => !removeIds.has(r.id)).map((r) => keepById.get(r.id) || r);
      savePeredachi(next);
    }

    const lines = [];

    if (autoResolved.length > 0) {
      lines.push(`✅ Автоматически объединено дублей: ${autoResolved.length}`);
      for (const g of autoResolved) {
        lines.push(
          `• Курс ${g.keep.kurs} — ${g.keep.dateISO}, ${g.keep.timeMSK} МСК (удалено записей: ${g.remove.length})`
        );
      }
    }

    if (ambiguous.length > 0) {
      lines.push('');
      lines.push('⚠️ Неоднозначные дубли — реши сама, какую версию оставить (ничего не удалено):');
      ambiguous.forEach((group, gi) => {
        lines.push('');
        lines.push(`Группа ${gi + 1}:`);
        group.forEach((r) => {
          lines.push(
            [
              `  id=${r.id}`,
              `курс=${r.kurs}${r.postfix ? ` (${r.postfix})` : ''}`,
              `дата=${r.dateISO} ${r.timeMSK} МСК`,
              `учитель=${r.teacher || '—'}`,
              `занятие=${r.zanyatie || '—'}`,
              `zoom=${r.zoomLink || '—'}`,
              `код=${r.zoomCode || '—'}`,
              `группа=${r.groupLink || '—'}`,
              `добавлено=${r.addedAt || '—'}`,
            ].join(', ')
          );
        });
      });
    }

    for (const chunk of chunkMessage(lines.join('\n'))) {
      await bot.sendMessage(chatId, chunk);
    }
  } catch (err) {
    console.error('[peredachi] ошибка поиска дублей:', err.message);
    await bot.sendMessage(chatId, 'Не получилось проверить дубли 😔');
  }
}

bot.onText(/^\/дубли(?:@\S+)?$/, (msg) => {
  execDubli(msg.chat.id);
});

// Разовая/повторная проверка volume на записи, сохранённые ещё до того, как
// /добавить стал разбивать "Занятие N + Медитация M" на две записи. Находит
// такие комбинированные zanyatie, уверенно делимые — разбивает на две записи
// (сохраняя дату/время/ссылки) и удаляет исходную; неуверенно делимые —
// оставляет как есть и показывает текстом, чтобы разобрать вручную.
async function execRazdelit(chatId) {
  if (!isTrustedUser(chatId)) {
    await bot.sendMessage(chatId, 'Эта команда доступна только организаторам.');
    return;
  }

  try {
    const all = readPeredachi();
    const { splittable, unresolved } = analyzeSplits(all);

    if (splittable.length === 0 && unresolved.length === 0) {
      await bot.sendMessage(chatId, 'Комбинированных записей не найдено.');
      return;
    }

    if (splittable.length > 0) {
      const removeIds = new Set(splittable.map((s) => s.original.id));
      const additions = splittable.flatMap((s) => s.parts);
      const next = all.filter((r) => !removeIds.has(r.id)).concat(additions);
      savePeredachi(next);
    }

    const lines = [];

    if (splittable.length > 0) {
      lines.push(`✅ Разделено записей: ${splittable.length}`);
      for (const s of splittable) {
        const dateLabel = s.original.dateISO || 'дата неизвестна';
        const timeLabel = s.original.timeMSK ? `, ${s.original.timeMSK} МСК` : '';
        lines.push(`• ${dateLabel}${timeLabel} — было: "${s.original.zanyatie}"`);
      }
    }

    if (unresolved.length > 0) {
      lines.push('');
      lines.push('⚠️ Не удалось разделить автоматически — раздели вручную:');
      unresolved.forEach((r) => {
        lines.push(`— id=${r.id}, ${r.dateISO || '?'} ${r.timeMSK || ''} МСК — "${r.zanyatie}"`);
      });
    }

    for (const chunk of chunkMessage(lines.join('\n'))) {
      await bot.sendMessage(chatId, chunk);
    }
  } catch (err) {
    console.error('[peredachi] ошибка разделения комбинированных записей:', err.message);
    await bot.sendMessage(chatId, 'Не получилось выполнить разделение 😔');
  }
}

bot.onText(/^\/разделить(?:@\S+)?$/, (msg) => {
  execRazdelit(msg.chat.id);
});

// Таблица соответствий "internal group id → пригласительная ссылка" — нужна,
// чтобы /добавить мог автоматически подменять внутренние ссылки
// (https://t.me/c/<id>/<номер>, не открываются у тех, кто не в группе) на
// рабочие пригласительные. Без аргументов — показывает весь список.
async function execGruppy(chatId, argText) {
  if (!isTrustedUser(chatId)) {
    await bot.sendMessage(chatId, 'Эта команда доступна только организаторам.');
    return;
  }

  try {
    if (!argText) {
      const map = readGroupLinks();
      const rows = Object.entries(map);
      if (rows.length === 0) {
        await bot.sendMessage(chatId, 'Список соответствий пуст.');
        return;
      }
      const lines = rows.map(([id, link]) => `${id} → ${link}`);
      await bot.sendMessage(chatId, `Текущие соответствия:\n${lines.join('\n')}`);
      return;
    }

    const parts = argText.split(/\s+/);
    if (parts.length !== 2) {
      await bot.sendMessage(
        chatId,
        'Использование: /группы <internal_id> <пригласительная_ссылка>\nНапример: /группы 3698510352 https://t.me/+Va-z6dHKYT81OWVk'
      );
      return;
    }

    const [internalId, inviteLink] = parts;
    setGroupLink(internalId, inviteLink);
    await bot.sendMessage(chatId, `Добавлено соответствие: ID ${internalId} → ${inviteLink}`);
  } catch (err) {
    console.error('[group-links] ошибка сохранения соответствия:', err.message);
    await bot.sendMessage(chatId, 'Не получилось сохранить соответствие 😔');
  }
}

bot.onText(/^\/группы(?:@\S+)?(?:\s+([\s\S]+))?$/, (msg, match) => {
  execGruppy(msg.chat.id, match[1] ? match[1].trim() : '');
});

// Разовая/повторная проверка volume на записи с внутренней ссылкой
// (https://t.me/c/<id>/<номер>), для которой к этому моменту уже появилось
// соответствие в /data/group-links.json — например, добавили его через
// /группы уже после того, как эти записи были сохранены.
async function execObnovitSsylki(chatId) {
  if (!isTrustedUser(chatId)) {
    await bot.sendMessage(chatId, 'Эта команда доступна только организаторам.');
    return;
  }

  try {
    const all = readPeredachi();
    const updated = [];

    for (const record of all) {
      const invite = resolveInviteLink(record.groupLink);
      if (!invite) continue;
      record.groupLink = invite;
      updated.push(record);
    }

    if (updated.length === 0) {
      await bot.sendMessage(chatId, 'Записей для обновления не найдено.');
      return;
    }

    savePeredachi(all);

    const lines = updated.map(
      (r) => `• Курс ${r.kurs}${r.postfix ? ` (${r.postfix})` : ''} — ${r.dateISO || 'дата неизвестна'}`
    );
    await bot.sendMessage(chatId, `✅ Обновлено записей: ${updated.length}\n${lines.join('\n')}`);
  } catch (err) {
    console.error('[peredachi] ошибка обновления ссылок:', err.message);
    await bot.sendMessage(chatId, 'Не получилось обновить ссылки 😔');
  }
}

bot.onText(/^\/обновитьссылки(?:@\S+)?$/, (msg) => {
  execObnovitSsylki(msg.chat.id);
});

// ДД.ММ.ГГГГ или ГГГГ-ММ-ДД -> ГГГГ-ММ-ДД (как в dateISO), иначе null.
function parseDateArg(token) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(token);
  if (iso) return token;
  const ru = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(token);
  if (!ru) return null;
  const [, d, m, y] = ru;
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

// /удалить <курс> <дата> [время] — курс как везде (1-6 или "медитация",
// через recordMatchesKurs — понимает и postfix-диапазоны экспресс-курсов);
// дата — ДД.ММ.ГГГГ или ГГГГ-ММ-ДД (через parseDateArg). Если на эту дату
// у курса несколько записей с разным временем — ничего не удаляет, только
// показывает варианты и просит уточнить время третьим параметром.
async function execUdalit(chatId, argText) {
  if (!isTrustedUser(chatId)) {
    await bot.sendMessage(chatId, 'Эта команда доступна только организаторам.');
    return;
  }

  const usage = 'Использование: /удалить <курс> <дата> [время]\nНапример: /удалить 6 2026-08-26\nили /удалить 6 2026-08-26 17:00, если записей на эту дату несколько';

  if (!argText) {
    await bot.sendMessage(chatId, usage);
    return;
  }

  const tokens = argText.split(/\s+/);
  if (tokens.length < 2 || tokens.length > 3) {
    await bot.sendMessage(chatId, usage);
    return;
  }

  const [kursArg, dateToken, timeArg] = tokens;
  const dateISO = parseDateArg(dateToken);

  if (!dateISO) {
    await bot.sendMessage(chatId, `Не понял дату "${dateToken}".\n\n${usage}`);
    return;
  }

  try {
    const all = readPeredachi();
    let matches = all.filter((r) => r.dateISO === dateISO && recordMatchesKurs(r, kursArg));

    if (matches.length === 0) {
      await bot.sendMessage(chatId, `Запись не найдена: Курс ${kursArg} — ${dateISO}.`);
      return;
    }

    if (timeArg) {
      matches = matches.filter((r) => String(r.timeMSK || '').trim() === timeArg);
      if (matches.length === 0) {
        await bot.sendMessage(chatId, `Запись не найдена: Курс ${kursArg} — ${dateISO}, ${timeArg} МСК.`);
        return;
      }
    }

    if (matches.length > 1) {
      const lines = matches.map((r) => `— ${r.timeMSK || '?'} МСК — ${r.zanyatie || '—'}`);
      await bot.sendMessage(
        chatId,
        `Найдено несколько записей: Курс ${kursArg} — ${dateISO}:\n${lines.join('\n')}\n\nУточни время, например: /удалить ${kursArg} ${dateISO} ${matches[0].timeMSK || 'ЧЧ:ММ'}`
      );
      return;
    }

    const removed = matches[0];
    savePeredachi(all.filter((r) => r.id !== removed.id));

    const kursLabel = removed.postfix ? `${removed.kurs} (${removed.postfix})` : removed.kurs || '?';
    await bot.sendMessage(
      chatId,
      `Удалено: Курс ${kursLabel} — ${removed.dateISO}, ${removed.timeMSK || '?'} МСК — ${removed.zanyatie || '—'}`
    );
  } catch (err) {
    console.error('[peredachi] ошибка удаления записи:', err.message);
    console.error(err.stack);
    await bot.sendMessage(chatId, 'Не получилось удалить запись 😔');
  }
}

bot.onText(/^\/удалить(?:@\S+)?(?:\s+([\s\S]+))?$/, (msg, match) => {
  execUdalit(msg.chat.id, match[1] ? match[1].trim() : '');
});

// Разовая/повторная проверка volume на записи с одинаковым kurs+dateISO+
// groupLink, но разным timeMSK — старую запись со сдвинутым временем не
// удалили при добавлении новой (тот же поток, просто перенос). Для каждой
// такой группы автоматически оставляет запись с самым поздним addedAt и
// удаляет более старые версии. Если groupLink разный — не группируются
// (независимые потоки), см. peredachi/stale.js.
async function execUstarevshie(chatId) {
  if (!isTrustedUser(chatId)) {
    await bot.sendMessage(chatId, 'Эта команда доступна только организаторам.');
    return;
  }

  try {
    const all = readPeredachi();
    const resolved = resolveStaleTimeGroups(all);

    if (resolved.length === 0) {
      await bot.sendMessage(chatId, 'Записей с устаревшим временем не найдено.');
      return;
    }

    const removeIds = new Set(resolved.flatMap((g) => g.remove.map((r) => r.id)));
    savePeredachi(all.filter((r) => !removeIds.has(r.id)));

    const lines = [`✅ Почищено групп: ${resolved.length}`];
    resolved.forEach((g, gi) => {
      const kursLabel = g.keep.postfix ? `${g.keep.kurs} (${g.keep.postfix})` : g.keep.kurs;
      lines.push('');
      lines.push(`Группа ${gi + 1}: курс ${kursLabel}, дата ${g.keep.dateISO}`);
      lines.push(`  оставлено: id=${g.keep.id}, время=${g.keep.timeMSK} МСК, добавлено=${g.keep.addedAt || '—'}, "${g.keep.zanyatie || '—'}"`);
      g.remove.forEach((r) => {
        lines.push(`  удалено: id=${r.id}, время=${r.timeMSK || '?'} МСК, добавлено=${r.addedAt || '—'}, "${r.zanyatie || '—'}"`);
      });
    });

    for (const chunk of chunkMessage(lines.join('\n'))) {
      await bot.sendMessage(chatId, chunk);
    }
  } catch (err) {
    console.error('[peredachi] ошибка очистки устаревших записей:', err.message);
    console.error(err.stack);
    await bot.sendMessage(chatId, 'Не получилось почистить устаревшие записи 😔');
  }
}

bot.onText(/^\/устаревшие(?:@\S+)?$/, (msg) => {
  execUstarevshie(msg.chat.id);
});

// Разовая очистка volume от записей, где есть zoomLink, но groupLink пустой —
// для них нет способа связаться с учителем при проблемах, а исходный чат
// восстановить неоткуда. Удаляет сразу (не список для ручного разбора, как
// /дубли/устаревшие) — этот случай однозначен, альтернативы нет.
async function execBezgruppy(chatId) {
  if (!isTrustedUser(chatId)) {
    await bot.sendMessage(chatId, 'Эта команда доступна только организаторам.');
    return;
  }

  try {
    const all = readPeredachi();
    const toRemove = all.filter((r) => String(r.zoomLink || '').trim() && !String(r.groupLink || '').trim());

    if (toRemove.length === 0) {
      await bot.sendMessage(chatId, 'Записей без ссылки на чат не найдено.');
      return;
    }

    const removeIds = new Set(toRemove.map((r) => r.id));
    savePeredachi(all.filter((r) => !removeIds.has(r.id)));

    const lines = toRemove.map((r) => {
      const kursLabel = r.postfix ? `${r.kurs} (${r.postfix})` : r.kurs || '?';
      return `• Курс ${kursLabel} — ${r.dateISO || '?'}, ${r.timeMSK || '?'} МСК — ${r.zanyatie || '—'}`;
    });

    for (const chunk of chunkMessage(`🗑 Удалено записей без ссылки на чат: ${toRemove.length}\n${lines.join('\n')}`)) {
      await bot.sendMessage(chatId, chunk);
    }
  } catch (err) {
    console.error('[peredachi] ошибка очистки записей без groupLink:', err.message);
    console.error(err.stack);
    await bot.sendMessage(chatId, 'Не получилось почистить записи без ссылки на чат 😔');
  }
}

bot.onText(/^\/безгруппы(?:@\S+)?$/, (msg) => {
  execBezgruppy(msg.chat.id);
});

// ===== Новое событие в афише (/new) =====
// Сессия по chatId: history — messages для Anthropic (весь диалог, чтобы
// уточнения не теряли уже распознанный контекст), parsed — последний
// собранный объект события, stage — 'collecting' (ждём описание/уточнения)
// или 'confirming' (показана карточка с кнопками Да/Отменить).
const eventSessions = new Map();

async function execNew(chatId) {
  eventSessions.set(chatId, { history: [], parsed: null, stage: 'collecting' });
  await bot.sendMessage(
    chatId,
    'Добавляем новое событие в афишу 🙏\n\nОпиши его одним сообщением — программа, формат (онлайн/офлайн/запись), кто ведёт, дата и время.\n\nНапример:\n«Пять домов, офлайн, Мария и Питер Мертал, 26 августа в 15:00 по Москве»\n\nЧтобы отменить в любой момент — напиши «отмена».'
  );
}

bot.onText(/^\/new(?:@\S+)?$/, (msg) => {
  execNew(msg.chat.id);
});

async function handleEventDescription(chatId, text) {
  const trimmed = text.trim();

  if (/^(отмена|cancel)$/i.test(trimmed)) {
    eventSessions.delete(chatId);
    await bot.sendMessage(chatId, 'Отменено.');
    return;
  }

  const session = eventSessions.get(chatId);
  if (!session) return;

  session.history.push({ role: 'user', content: trimmed });

  try {
    const { parsed, assistantText } = await extractEvent(session.history);
    session.history.push({ role: 'assistant', content: assistantText });
    session.parsed = parsed;

    const { valid, missing } = validateEvent(parsed);
    if (!valid) {
      await bot.sendMessage(
        chatId,
        `Не хватает: ${missing.join(', ')}.\nДопиши, пожалуйста, только эту информацию (можно одним сообщением) — остальное я уже понял.`
      );
      return;
    }

    const complete = fillTimezones(parsed);
    session.parsed = complete;
    session.stage = 'confirming';

    await bot.sendMessage(chatId, buildConfirmationText(complete), {
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Да, добавить', callback_data: 'newevent_confirm' },
            { text: '❌ Отменить', callback_data: 'newevent_cancel' },
          ],
        ],
      },
    });
  } catch (err) {
    console.error('[events] ошибка распознавания:', err.message);
    await bot.sendMessage(chatId, `Не получилось разобрать описание 😔 ${err.message}\nПопробуй переформулировать.`);
  }
}

bot.on('callback_query', async (query) => {
  const data = query.data;
  if (data !== 'newevent_confirm' && data !== 'newevent_cancel') return;

  const chatId = query.message.chat.id;
  const session = eventSessions.get(chatId);

  if (!session || session.stage !== 'confirming') {
    await bot.answerCallbackQuery(query.id, { text: 'Сессия истекла, начни заново командой /new' });
    return;
  }

  await bot.editMessageReplyMarkup(
    { inline_keyboard: [] },
    { chat_id: chatId, message_id: query.message.message_id }
  );

  if (data === 'newevent_cancel') {
    eventSessions.delete(chatId);
    await bot.answerCallbackQuery(query.id);
    await bot.sendMessage(chatId, 'Отменено.');
    return;
  }

  try {
    const addedBy = query.from.username ? `@${query.from.username}` : query.from.first_name || '';
    addEvent(session.parsed, addedBy);
    eventSessions.delete(chatId);
    await bot.answerCallbackQuery(query.id, { text: 'Добавлено!' });
    await bot.sendMessage(chatId, '✅ Событие добавлено в афишу! На сайте появится при следующем обновлении страницы.');
  } catch (err) {
    console.error('[events] ошибка сохранения:', err.message);
    await bot.answerCallbackQuery(query.id, { text: 'Ошибка сохранения' });
    await bot.sendMessage(chatId, `Не получилось сохранить 😔 ${err.message}`);
  }
});

bot.on('callback_query', async (query) => {
  const data = query.data || '';
  if (data !== PRO_NOOP_CALLBACK && !data.startsWith(PRO_TOGGLE_PREFIX)) return;

  const chatId = query.message.chat.id;

  if (data === PRO_NOOP_CALLBACK) {
    await bot.answerCallbackQuery(query.id);
    return;
  }

  if (!isTrustedUser(chatId)) {
    await bot.answerCallbackQuery(query.id, { text: 'Команда недоступна' });
    return;
  }

  const itemKey = data.slice(PRO_TOGGLE_PREFIX.length);
  if (!isKnownItem(itemKey)) {
    await bot.answerCallbackQuery(query.id);
    return;
  }

  try {
    const dateKey = baliDateString();
    const day = toggleProItem(dateKey, itemKey);
    const { text, reply_markup } = buildProMessage(day);

    await bot.editMessageText(text, {
      chat_id: chatId,
      message_id: query.message.message_id,
      reply_markup,
    });
    await bot.answerCallbackQuery(query.id);
  } catch (err) {
    console.error('[proekty] ошибка сохранения:', err.message);
    await bot.answerCallbackQuery(query.id, { text: 'Ошибка сохранения' });
  }
});

// ===== Габариты Ozon (/габариты) =====
// Сессия по chatId копит распознанные данные с нескольких фото одного
// товара (этикетка+линейка, отдельно весы), пока не наберётся достаточно
// данных или не истечёт ~2 минуты с первого фото. pending — счётчик фото,
// которые сейчас в обработке (ждём ответ Anthropic) — пока он больше 0,
// сессию не завершаем, чтобы не потерять данные фото, которое ещё летит.
const gabaritySessions = new Map();
const GABARITY_DEBOUNCE_MS = 8 * 1000; // тишина после последнего фото перед обработкой
const GABARITY_MAX_MS = 2 * 60 * 1000; // жёсткий потолок сессии с первого фото

function clearGabarityTimers(session) {
  if (session.debounceTimer) clearTimeout(session.debounceTimer);
  if (session.maxTimer) clearTimeout(session.maxTimer);
}

function isGabaritySessionComplete(session) {
  return Boolean(
    session.articleId &&
      session.width != null &&
      session.length != null &&
      session.height != null &&
      session.weightKg != null
  );
}

function scheduleGabarityDebounce(chatId) {
  const session = gabaritySessions.get(chatId);
  if (!session) return;
  if (session.debounceTimer) clearTimeout(session.debounceTimer);
  session.debounceTimer = setTimeout(() => finalizeGabaritySession(chatId), GABARITY_DEBOUNCE_MS);
}

// После обработки фото (или ответа на уточнение) решает, завершать сессию
// сейчас или подождать ещё немного — единая точка входа, чтобы условие
// "pending === 0 && не ждём уточнения" не дублировалось в трёх местах.
function maybeAdvanceGabaritySession(chatId) {
  const session = gabaritySessions.get(chatId);
  if (!session || session.pending > 0 || session.awaitingClarification) return;

  if (isGabaritySessionComplete(session)) {
    finalizeGabaritySession(chatId);
  } else {
    scheduleGabarityDebounce(chatId);
  }
}

// Возвращает список measurements с axis "unknown" — их не удалось привязать
// к стороне автоматически, вызывающий код решает, нужно ли уточнение.
function mergeGabarityResult(session, result) {
  if (result.articleId && !session.articleId) {
    session.articleId = result.articleId;
  }
  if (result.weightKg !== null && session.weightKg == null) {
    session.weightKg = result.weightKg;
  }

  const unknowns = [];
  for (const m of result.measurements) {
    if (m.axis === 'unknown') {
      unknowns.push(m.valueCm);
      continue;
    }
    if (session[m.axis] == null) {
      session[m.axis] = m.valueCm;
    }
  }
  return unknowns;
}

async function finalizeGabaritySession(chatId) {
  const session = gabaritySessions.get(chatId);
  if (!session) return;
  clearGabarityTimers(session);
  gabaritySessions.delete(chatId);

  try {
    if (!session.articleId) {
      await bot.sendMessage(
        chatId,
        'Не удалось распознать артикул ни на одном фото 😔 Пришли фото этикетки с артикулом ещё раз, покрупнее и почётче.'
      );
      return;
    }

    let lookup;
    try {
      lookup = findArticle(session.articleId);
    } catch (err) {
      if (err.code === 'ARTICLES_NOT_LOADED') {
        await bot.sendMessage(chatId, 'Список артикулов ещё не загружен — сначала пришли его командой /z.');
        return;
      }
      throw err;
    }

    if (!lookup) {
      await bot.sendMessage(
        chatId,
        `Артикул "${session.articleId}" не найден в загруженном списке 😔 Проверь, актуален ли файл (/z), или сверь артикул вручную.`
      );
      return;
    }

    const text = buildGabarityText({
      sku: lookup.sku,
      articleId: session.articleId,
      widthCm: session.width,
      lengthCm: session.length,
      heightCm: session.height,
      weightKg: session.weightKg,
    });

    await bot.sendMessage(chatId, text);
  } catch (err) {
    console.error('[gabarity] ошибка завершения сессии:', err.message);
    await bot.sendMessage(chatId, `Не получилось собрать результат 😔 ${err.message}`);
  }
}

// Возвращает true, если сообщение было уточнением стороны измерения и уже
// обработано (вызывающий код должен остановиться и не передавать текст
// дальше другим обработчикам).
async function handleGabarityClarification(chatId, text) {
  const session = gabaritySessions.get(chatId);
  if (!session || !session.awaitingClarification) return false;

  const answer = text.trim().toLowerCase();
  const axisMap = {
    ширина: 'width',
    ш: 'width',
    длина: 'length',
    длинна: 'length',
    д: 'length',
    высота: 'height',
    в: 'height',
  };
  const axis = axisMap[answer];

  if (!axis) {
    await bot.sendMessage(chatId, 'Не понял ответ — напиши одно слово: ширина, длина или высота.');
    return true;
  }

  if (session[axis] == null) {
    session[axis] = session.awaitingClarification.valueCm;
  }
  session.awaitingClarification = null;

  maybeAdvanceGabaritySession(chatId);
  return true;
}

async function execGabarity(chatId) {
  await bot.sendMessage(
    chatId,
    'Помогаю поправить габариты товара для Ozon 📦\n\n' +
      '1) Если ещё не загружала список артикулов — пришли его командой /z (.csv или .xlsx, колонки Артикул, SKU, Название).\n\n' +
      '2) Дальше просто присылай фото товара: этикетка с артикулом и линейка (см), и по желанию — фото весов (кг). Можно одним фото, если видно всё сразу, можно несколькими подряд (у тебя есть ~2 минуты между фото) — я сам соберу данные и пришлю готовый текст для техподдержки Ozon.'
  );
}

bot.onText(/^\/габариты(?:@\S+)?$/, (msg) => {
  execGabarity(msg.chat.id);
});

bot.on('photo', async (msg) => {
  const chatId = msg.chat.id;

  // /габариты — личный 1:1 сценарий; в группах бот на фото не реагирует.
  if (msg.chat.type !== 'private') return;

  // Во время /приход фото — это лист накладной, а не габариты.
  if (prihodHooks.handlePhoto(msg)) return;
  if (fotoHooks.handlePhoto(msg)) return;

  if (!gabarityConfigured) {
    await bot.sendMessage(chatId, 'Распознавание фото пока не настроено (нет ANTHROPIC_API_KEY) 😔');
    return;
  }

  let session = gabaritySessions.get(chatId);
  const isNewSession = !session;
  if (!session) {
    session = {
      pending: 0,
      articleId: null,
      width: null,
      length: null,
      height: null,
      weightKg: null,
      awaitingClarification: null,
      debounceTimer: null,
      maxTimer: null,
    };
    gabaritySessions.set(chatId, session);
    session.maxTimer = setTimeout(() => finalizeGabaritySession(chatId), GABARITY_MAX_MS);
  }

  if (session.debounceTimer) {
    clearTimeout(session.debounceTimer);
    session.debounceTimer = null;
  }
  session.pending += 1;

  if (isNewSession) {
    bot
      .sendMessage(
        chatId,
        '🔍 Вижу фото, распознаю... Если это не всё — пришли остальные фото (этикетка+линейка, весы) в течение пары минут, я сам соберу данные вместе.'
      )
      .catch(() => {});
  }

  try {
    const photos = msg.photo;
    const best = photos[photos.length - 1];
    const fileLink = await bot.getFileLink(best.file_id);
    const response = await fetch(fileLink);
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const result = await analyzePhoto(buffer);
    const unknowns = mergeGabarityResult(session, result);

    if (unknowns.length > 0 && !session.awaitingClarification) {
      session.awaitingClarification = { valueCm: unknowns[0] };
      await bot.sendMessage(
        chatId,
        `На фото вижу измерение ${unknowns[0]} см, но не могу понять, это ширина, длина или высота — уточни, пожалуйста, одним словом (ширина / длина / высота).`
      );
    }
  } catch (err) {
    console.error('[gabarity] ошибка обработки фото:', err.message);
    await bot.sendMessage(chatId, 'Не получилось обработать это фото 😔 Попробуй переслать его ещё раз.');
  } finally {
    session.pending -= 1;
    maybeAdvanceGabaritySession(chatId);
  }
});

// ===== Загрузка списка артикулов (/z) =====
// Файл можно прислать как есть с подписью-командой, либо сначала отправить
// команду, а файл — следующим сообщением (ждём до ARTICLES_UPLOAD_WAIT_MS).
const pendingArticlesUpload = new Map();
const ARTICLES_UPLOAD_WAIT_MS = 5 * 60 * 1000;

async function processArticlesDocument(chatId, document) {
  const fileName = document.file_name || '';
  if (!/\.(csv|xlsx|xls)$/i.test(fileName)) {
    await bot.sendMessage(chatId, 'Нужен файл в формате .csv, .xlsx или .xls с колонками Артикул, SKU, Название.');
    return;
  }

  try {
    const fileLink = await bot.getFileLink(document.file_id);
    const response = await fetch(fileLink);
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const count = saveArticlesFile(buffer);
    await bot.sendMessage(chatId, `✅ Загружено артикулов: ${count}. Список сохранён и заменил предыдущий.`);
  } catch (err) {
    console.error('[gabarity] ошибка загрузки списка артикулов:', err.message);
    await bot.sendMessage(chatId, `Не получилось загрузить файл 😔 ${err.message}`);
  }
}

// bot.onText матчится только против msg.text — у сообщения с документом
// текста нет (только caption, если он есть), поэтому вариант "команда
// подписью к файлу" целиком обрабатывается ниже в bot.on('document', ...).
async function execZ(chatId) {
  pendingArticlesUpload.set(chatId, Date.now());
  await bot.sendMessage(
    chatId,
    'Пришли файл со списком артикулов (.csv или .xlsx) — колонки Артикул, SKU, Название. Новый файл заменит предыдущий.'
  );
}

bot.onText(/^\/z(?:@\S+)?$/, (msg) => {
  execZ(msg.chat.id);
});

// Отчёт Озона «Платное размещение» (xlsx), присланный Еленой: бот сам узнаёт
// его по колонкам и отвечает сводкой. Любой другой xlsx молча пропускаем.
async function handleFboPlacementDocument(chatId, document) {
  try {
    const fileLink = await bot.getFileLink(document.file_id);
    const response = await fetch(fileLink);
    const buffer = Buffer.from(await response.arrayBuffer());
    const items = fboPlacement.parseReport(buffer);
    await sendFbo([chatId], fboPlacement.buildSummary(items, fbo.isFood));
    return true;
  } catch (err) {
    if (String(err.message).startsWith(fboPlacement.NOT_REPORT_PREFIX)) return false;
    console.error('[fbo] ошибка разбора отчёта о размещении:', err.message);
    await bot.sendMessage(chatId, `Не получилось разобрать отчёт 😔 ${err.message}`);
    return true;
  }
}

bot.on('document', async (msg) => {
  const chatId = msg.chat.id;
  if (/^\/заказы_сверка/i.test((msg.caption || '').trim()) && isTrustedUser(chatId)) {
    try {
      await bot.sendMessage(chatId, 'Сверяю файл с данными бота… это может занять пару минут ⏳');
      const link = await bot.getFileLink(msg.document.file_id);
      const buf = Buffer.from(await (await fetch(link)).arrayBuffer());
      const text = await ordersReport.compareWithFile(buf, (msg.caption || '').replace(/^\/заказы_сверка(?:@\S+)?/i, ''));
      for (const chunk of ordersReport.splitMessage(text)) await bot.sendMessage(chatId, chunk);
    } catch (err) {
      console.error('[orders] сверка файла:', err.message);
      await bot.sendMessage(chatId, `Не получилось 😔 ${err.message}`);
    }
    return;
  }
  if (await prihodHooks.handleDocument(msg)) return;
  if (await fotoHooks.handleDocument(msg)) return;
  const caption = (msg.caption || '').trim();
  const isUploadCommand = /^\/z(?:@\S+)?$/.test(caption);
  const waitingSince = pendingArticlesUpload.get(chatId);

  if (!isUploadCommand && !waitingSince && isTrustedUser(chatId) && /\.xlsx$/i.test(msg.document?.file_name || '')) {
    if (await handleAccrualsDocument(chatId, msg.document)) return;
    if (await handleFboPlacementDocument(chatId, msg.document)) return;
  }

  if (!isUploadCommand && !waitingSince) return;

  pendingArticlesUpload.delete(chatId);

  if (!isUploadCommand && Date.now() - waitingSince > ARTICLES_UPLOAD_WAIT_MS) {
    await bot.sendMessage(chatId, 'Слишком долго ждал файл — отправь команду /z заново.');
    return;
  }

  await processArticlesDocument(chatId, msg.document);
});

// ===== Перевод в группах (по кнопке) =====
async function execTranslateOn(chatId, chatType) {
  if (chatType !== 'group' && chatType !== 'supergroup') {
    await bot.sendMessage(chatId, 'Перевод можно включить только в групповом чате.');
    return;
  }

  try {
    enableTranslate(chatId);
  } catch (err) {
    console.error('[translate] не удалось сохранить включение перевода на диск:', err.message);
    await bot.sendMessage(chatId, `Не получилось сохранить настройку 😔 ${err.message}\nПроверь, подключён ли volume.`);
    return;
  }

  await bot.sendMessage(
    chatId,
    '✅ Перевод включён для этой группы. Под каждым новым нетривиальным сообщением (en/es/ru) появятся кнопки "🔄 Translate / Traducir / Перевести" и "💬 Reply / Responder / Ответить".\n\nВажно: у бота в @BotFather должен быть отключён Privacy Mode (Group Privacy → Disabled), иначе он не увидит сообщения без команд.'
  );
}

bot.onText(/^\/translate_on(?:@\S+)?$/, (msg) => {
  execTranslateOn(msg.chat.id, msg.chat.type);
});

async function execTranslateOff(chatId) {
  try {
    disableTranslate(chatId);
  } catch (err) {
    console.error('[translate] не удалось сохранить выключение перевода на диск:', err.message);
    await bot.sendMessage(chatId, `Не получилось сохранить настройку 😔 ${err.message}\nПроверь, подключён ли volume.`);
    return;
  }

  await bot.sendMessage(chatId, '🛑 Перевод выключен для этой группы.');
}

bot.onText(/^\/translate_off(?:@\S+)?$/, (msg) => {
  execTranslateOff(msg.chat.id);
});

// chatId:userId -> { originalMessageId, originalText, targetLang } — кто из
// участников нажал "💬 Ответить" и на чьё сообщение (и на каком языке)
// отвечает. Как и dnevnikSelectedEntryId выше — чисто UI-состояние текущего
// шага, не персистится на диск, переживать рестарт контейнера не обязательно.
const pendingTranslateReply = new Map();

function pendingReplyKey(chatId, userId) {
  return `${chatId}:${userId}`;
}

// Следующий текст/голос от того же пользователя в этом чате после нажатия
// "💬 Ответить" — переводится на язык собеседника и уходит reply'ем на его
// исходное сообщение. Если по ответу непонятно, что имелось в виду — вместо
// пересылки бот переспрашивает (reply на сам этот ответ) на языке отвечающего
// и оставляет ожидание активным, чтобы можно было попробовать ещё раз.
// Возвращает true, если текст обработан как ответ собеседнику (в любом из
// двух исходов) — тогда bot.on('message')/bot.on('voice') не должны идти
// дальше по обычной цепочке (кнопка перевода на этот текст не нужна).
async function handleTranslateReplyText(chatId, userId, incomingMessageId, text) {
  if (!userId) return false;
  const key = pendingReplyKey(chatId, userId);
  const pending = pendingTranslateReply.get(key);
  if (!pending) return false;

  try {
    const result = await translateReply(text, {
      originalText: pending.originalText,
      targetLang: pending.targetLang,
    });

    if (result.clear && result.translation) {
      pendingTranslateReply.delete(key);
      await bot.sendMessage(chatId, result.translation, { reply_to_message_id: pending.originalMessageId });
    } else {
      const question = result.clarifyingQuestion || 'Не могу понять ответ — сформулируй, пожалуйста, иначе.';
      await bot.sendMessage(chatId, question, { reply_to_message_id: incomingMessageId });
      // pending намеренно не трогаем — тот же пользователь может ответить ещё раз тем же способом
    }
  } catch (err) {
    console.error('[translate] ошибка обработки ответа собеседнику:', err.message);
    await bot.sendMessage(chatId, 'Не получилось перевести ответ 😔 Попробуй ещё раз.', {
      reply_to_message_id: incomingMessageId,
    });
  }

  return true;
}

// Любой участник whitelisted-группы (включая Elena — кнопки больше не
// исключение только для собеседника) — под его сообщением появляются кнопки
// "🔄 Перевести" и "💬 Ответить" (см. buildTranslatePrompt в translate/view.js),
// а не автоматический перевод. Пропускаем только сообщения самого бота и
// тривиальные реплики (isTrivialMessage — приветствия/"ок"/эмодзи-реакции).
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text;

  if (!text || text.startsWith('/')) return;
  if (msg.chat.type !== 'group' && msg.chat.type !== 'supergroup') return;
  if (msg.from?.is_bot) return;
  if (botId && msg.from?.id === botId) return;
  if (!isTranslateEnabled(chatId)) return;

  // Проверяем до постановки кнопок — сообщение может быть чьим-то ответом
  // собеседнику после нажатия "💬 Ответить" (см. handleTranslateReplyText).
  if (await handleTranslateReplyText(chatId, msg.from?.id, msg.message_id, text)) return;

  if (isTrivialMessage(text)) return;

  const { text: promptText, reply_markup } = buildTranslatePrompt(msg.message_id);
  try {
    await bot.sendMessage(chatId, promptText, { reply_to_message_id: msg.message_id, reply_markup });
  } catch (err) {
    console.error('[translate] ошибка отправки кнопки перевода:', err.message);
  }
});

// Нажатие "🔄 Перевести" — переводит именно то сообщение, под которым была
// кнопка (query.message.reply_to_message, Telegram сам прикладывает его к
// callback_query), на домашний язык Elena (или обратно, если сообщение уже на
// нём — см. translateToDefaultTarget), и заменяет кнопки на
// "✅ Translated / Traducido / Переведено", чтобы не жать повторно. У каждого
// сообщения свой callback_data (messageId в TRANSLATE_FULL_PREFIX), поэтому
// при нескольких сообщениях подряд переводить можно выборочно.
bot.on('callback_query', async (query) => {
  const data = query.data || '';
  if (!data.startsWith(TRANSLATE_FULL_PREFIX)) return;

  const chatId = query.message.chat.id;
  const messageId = Number(data.slice(TRANSLATE_FULL_PREFIX.length));
  const original = query.message.reply_to_message;

  if (!original || original.message_id !== messageId || !original.text) {
    await bot.answerCallbackQuery(query.id, { text: 'Не нашёл исходное сообщение' });
    return;
  }

  try {
    const { translation } = await translateToDefaultTarget(original.text);
    await bot.sendMessage(chatId, translation, { reply_to_message_id: original.message_id });
    await bot.editMessageText(TRANSLATED_LABEL, {
      chat_id: chatId,
      message_id: query.message.message_id,
      reply_markup: { inline_keyboard: [] },
    });
    await bot.answerCallbackQuery(query.id);
  } catch (err) {
    console.error('[translate] ошибка перевода по кнопке:', err.message);
    await bot.answerCallbackQuery(query.id, { text: 'Ошибка перевода' });
  }
});

// Нажатие "💬 Ответить" — переводит бота в режим ожидания: запоминает язык
// собеседника (detectLanguage) и исходный текст, ничего пока не отправляя.
// Кнопки под сообщением намеренно остаются (в отличие от "🔄 Перевести") —
// на то же сообщение может ответить и другой участник, независимо.
bot.on('callback_query', async (query) => {
  const data = query.data || '';
  if (!data.startsWith(TRANSLATE_REPLY_PREFIX)) return;

  const chatId = query.message.chat.id;
  const messageId = Number(data.slice(TRANSLATE_REPLY_PREFIX.length));
  const original = query.message.reply_to_message;

  if (!original || original.message_id !== messageId || !original.text) {
    await bot.answerCallbackQuery(query.id, { text: 'Не нашёл исходное сообщение' });
    return;
  }

  try {
    const targetLang = await detectLanguage(original.text);
    pendingTranslateReply.set(pendingReplyKey(chatId, query.from.id), {
      originalMessageId: original.message_id,
      originalText: original.text,
      targetLang,
    });
    await bot.answerCallbackQuery(query.id, { text: '✍️ Write your reply / Escribe tu respuesta / Напиши ответ' });
  } catch (err) {
    console.error('[translate] ошибка запуска режима ответа:', err.message);
    await bot.answerCallbackQuery(query.id, { text: 'Ошибка' });
  }
});

require('./ozon-form').init(bot, { quiet: !OZON_NOTIFY });

bot.on('polling_error', (err) => {
  console.error('Ошибка polling:', err.message);
});
