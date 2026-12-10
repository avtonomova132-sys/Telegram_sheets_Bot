# Graph Report - Telegram_sheets_Bot  (2026-12-10)

## Corpus Check
- 117 files · ~191,675 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 4 file(s) not represented in the graph (top: (none) 2, .example 1, .bak 1)

## Summary
- 1918 nodes · 5513 edges · 70 communities (66 shown, 4 thin omitted)
- Extraction: 86% EXTRACTED · 14% INFERRED · 0% AMBIGUOUS · INFERRED: 791 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `b37631ee`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- cardButtons.js
- index.js
- baliDateString
- ozonReminders.test.js
- ordersReport.js
- ozonMsg.test.js
- match.js
- hostAdmin.js
- feesWatch.js
- flow.js
- report.js
- training.js
- nomenclature.js
- peredachi/store.js
- assistantsSeries.js
- supplier.js
- fbo.js
- controlPoints.js
- disputes.js
- fboPlacement.js
- ozonMail.js
- escapeHtml
- accrualsReport.js
- STATE_PATH
- family.js
- test.js
- programNeeds.js
- returnsWatch.js
- chunkMessage
- fotoFlow.js
- translate.js
- hostReminder.js
- articles.js
- barcode.js
- recognize.js
- events/store.js
- actionsGuard.js
- helpersApi.js
- groupLinks.js
- package.json
- assistance.js
- query.js
- items-parser.js
- tasksSheet.test.js
- ozon-form/index.js
- xlsxFill.js
- generate_verse_image.py
- ПЕРЕДАЧА ПРОЕКТА: афиша Way.One (одна HTML-страница)
- sundayButtonWhen
- zadachi/store.js
- proekty/store.js
- proekty/view.js
- helperRoles.js
- tasksSheet.test.js
- sendParts
- Журнал изменений бота Maitreya
- eventLink
- returnsWatch.test.js
- translate/store.js
- @anthropic-ai/sdk
- catalog.js
- classify
- events/extract.js
- watch.js
- session-start.sh
- trivial.js
- gabarity/format.js
- .claude/CLAUDE.md

## God Nodes (most connected - your core abstractions)
1. `escapeHtml()` - 71 edges
2. `readJson()` - 46 edges
3. `updateScheduler()` - 31 edges
4. `STATE_PATH()` - 31 edges
5. `baliDateString()` - 30 edges
6. `sendToElena()` - 29 edges
7. `Ozon: ежедневная форма (цвет, садовые бирки) — `ozon-form/index.js`` - 29 edges
8. `createAnnouncePreview()` - 26 edges
9. `dense()` - 26 edges
10. `collectWeekEvents()` - 26 edges

## Surprising Connections (you probably didn't know these)
- `Структура и что уже реализовано` --references--> `firstWriteDone()`  [INFERRED]
  CLAUDE.md → prihod/fotoFlow.js
- `Структура и что уже реализовано` --references--> `prepareLine()`  [INFERRED]
  CLAUDE.md → prihod/recognize.js
- `Ключевые архитектурные решения (сквозные, применены во всех модулях)` --references--> `baliDateString()`  [INFERRED]
  CLAUDE.md → verse/progress.js
- `На что обратить внимание при доработках` --references--> `baliDateString()`  [INFERRED]
  CLAUDE.md → verse/progress.js
- `На что обратить внимание при доработках` --references--> `baliHour()`  [INFERRED]
  CLAUDE.md → verse/progress.js

## Import Cycles
- None detected.

## Communities (70 total, 4 thin omitted)

### Community 0 - "cardButtons.js"
Cohesion: 0.05
Nodes (162): ACKNOWLEDGED_DOUBTS, addCountedExtraForEvent(), addDaysUtc(), announceDiagnostics(), announceItems(), announceSignature(), announceSlotStep(), announceSummaryNote() (+154 more)

### Community 1 - "index.js"
Cohesion: 0.03
Nodes (56): EVENING_SUMMARY, formatSlotTime(), slotMinutes(), SLOTS, actionsKeyboard, app, bot, broadcastGroupIds (+48 more)

### Community 2 - "baliDateString"
Cohesion: 0.07
Nodes (71): Шестиразовый дневник (`dnevnik/`) — самая активно дорабатываемая фича, Anthropic, buildBatchSystemPrompt(), callModelForArray(), extractJson(), extractJsonArray(), formatPrincipleForPrompt(), hasContent() (+63 more)

### Community 3 - "ozonReminders.test.js"
Cohesion: 0.16
Nodes (20): checkOzonReminders(), add(), dueNow(), format(), fs, list(), load(), markSent() (+12 more)

### Community 4 - "ordersReport.js"
Cohesion: 0.07
Nodes (52): loadServiceAccount(), buildRows(), CMP_MONEY, colIndex(), colName(), compareSummary(), compareWithFile(), compareWithSheet() (+44 more)

### Community 5 - "ozonMsg.test.js"
Cohesion: 0.14
Nodes (20): addDays(), codeBlocks(), dm(), esc(), installMarker(), isOzonText(), mark(), periodLine() (+12 more)

### Community 6 - "match.js"
Cohesion: 0.12
Nodes (38): searchProducts(), barcodeKey(), makeContext(), remember(), resolveProduct(), uniqFamilies(), Anthropic, askModel() (+30 more)

### Community 7 - "hostAdmin.js"
Cohesion: 0.08
Nodes (56): ACTIVE_ROSTER, afterChange(), askHoldQuestions(), CONTEXTS, ctxByChat(), ctxFromArgs(), dayLabel(), elenaId() (+48 more)

### Community 8 - "feesWatch.js"
Cohesion: 0.07
Nodes (52): add(), ALWAYS, classify(), fs, list(), load(), norm(), path (+44 more)

### Community 9 - "flow.js"
Cohesion: 0.13
Nodes (44): askBadValue(), askNextAmbiguous(), askNextMark(), awaitingTemplate, build(), buildOstatki(), buildReport(), cancelRow (+36 more)

### Community 10 - "report.js"
Cohesion: 0.06
Nodes (46): RFC-4180, addDays(), azStartInstant(), baliNow(), BREAKFAST_MARKERS, buildTimeChangeHostNotice(), CONFIG_PATH, DAILY_CHECK_TABS_PATH (+38 more)

### Community 11 - "training.js"
Cohesion: 0.14
Nodes (43): trainingTick(), baliMondayKey(), BOOT_AT, chain, chunk5(), cleanTags(), confirm(), createPreview() (+35 more)

### Community 12 - "nomenclature.js"
Cohesion: 0.07
Nodes (48): checkAndRunNomenclature(), nomenclatureRecipients(), runNomenclatureCheck(), AccessError, articleBlock(), buildAuthors(), buildLongMessage(), buildMessages() (+40 more)

### Community 13 - "peredachi/store.js"
Cohesion: 0.12
Nodes (30): analyzeDuplicates(), completeness(), decideForAdd(), fieldValue(), hasConflict(), isSameEvent(), MATCH_FIELDS, checkReminders() (+22 more)

### Community 14 - "assistantsSeries.js"
Cohesion: 0.09
Nodes (46): fetchAssistanceEvents(), findAssistanceColumns(), getVHousesTab(), parseAssistanceEvents(), ALLOWED_LANGUAGES, buildNameTagMap(), buildSeriesCheckMessage(), fetchSeriesAssistanceEvents() (+38 more)

### Community 15 - "supplier.js"
Cohesion: 0.12
Nodes (30): Структура и что уже реализовано, normBarcode(), findFamilyByArticle(), codesCoverage(), sendCoverage(), articlesByBarcode(), buildIndex(), clean() (+22 more)

### Community 16 - "fbo.js"
Cohesion: 0.06
Nodes (73): buildMessage(), buildReport(), currentMessage(), dailyMessage(), debugMessage(), extractList(), fetchCatalog(), fetchPlacementFile() (+65 more)

### Community 17 - "controlPoints.js"
Cohesion: 0.16
Nodes (27): add(), closeByReport(), DETAIL_HOW, done(), dueNow(), fmtDate(), format(), formatDone() (+19 more)

### Community 18 - "disputes.js"
Cohesion: 0.10
Nodes (40): addDaysIso(), addFiledClaims(), addWriteoff(), approvalMessages(), buildReport(), candidatesFromWriteoffs(), daysSince(), dropDuplicatesOfWriteoffs() (+32 more)

### Community 19 - "fboPlacement.js"
Cohesion: 0.11
Nodes (31): buildColumns(), buildDigest(), buildPaidMessage(), buildSummary(), clean(), describeReport(), num(), paidNow() (+23 more)

### Community 20 - "ozonMail.js"
Cohesion: 0.14
Nodes (22): buildAlert(), buildScript(), CATEGORIES, CATEGORY_LABEL, createHandler(), reportError(), crypto, express (+14 more)

### Community 21 - "escapeHtml"
Cohesion: 0.15
Nodes (35): reminderHeaderText(), urgentTexts(), buildAllCoveredMessage(), buildCheckMessage(), buildCompactAllClosed(), buildCompactCheckBody(), buildHostReminderMessage(), buildThankYouHostMessage() (+27 more)

### Community 22 - "accrualsReport.js"
Cohesion: 0.20
Nodes (16): buildMessage(), clean(), fs, isRoutine(), lastReportTo(), money(), num(), parse() (+8 more)

### Community 23 - "STATE_PATH"
Cohesion: 0.24
Nodes (12): applyFixes(), getState(), markSent(), patchState(), pickNew(), readJson(), splitMessage(), writeJsonAtomic() (+4 more)

### Community 24 - "family.js"
Cohesion: 0.36
Nodes (10): articleBase(), baseNoWeight(), buildFamilies(), embeddedWeight(), isArchived(), leadWeight(), parseArticleWeight(), parsePieces() (+2 more)

### Community 25 - "test.js"
Cohesion: 0.12
Nodes (22): distribute(), SET_SIZES, savePending(), buildPlan(), buildText(), familyTotal(), hintMatch(), parseQty() (+14 more)

### Community 26 - "programNeeds.js"
Cohesion: 0.08
Nodes (70): bindSavedAci9ToTim(), coveredByWhitelist(), dayStr(), ddmmOf(), elenaId(), findTabFor(), handleCommand(), isElena() (+62 more)

### Community 27 - "returnsWatch.js"
Cohesion: 0.13
Nodes (27): candidatesFromReturns(), fetchWriteoffsApi(), checkReturnsWeekly(), collectDisputeReport(), classify(), debugSample(), fmtDate(), formatReport() (+19 more)

### Community 28 - "chunkMessage"
Cohesion: 0.11
Nodes (22): isTrustedUser(), trustedUserIds, execAssistenty(), execBezgruppy(), execBlizhaishiy(), execCheckAssistants(), execDubli(), execKursDetail() (+14 more)

### Community 29 - "fotoFlow.js"
Cohesion: 0.05
Nodes (83): assert, catalog, ctx, fakeEnv(), _fs, fs, fx(), _os (+75 more)

### Community 30 - "translate.js"
Cohesion: 0.17
Nodes (16): describeLanguages(), LANGUAGE_NAMES, LANGUAGE_ORDER, languageCodesUnion(), LANGUAGES, Anthropic, detectLanguage(), parseJsonResponse() (+8 more)

### Community 31 - "hostReminder.js"
Cohesion: 0.11
Nodes (32): Maitreya — бот-помощник Elena, Ключевые архитектурные решения (сквозные, применены во всех модулях), Переменные окружения (Railway), Стек и деплой, checkAndSendHostReminder(), fs, handleReminderCallback(), path (+24 more)

### Community 32 - "articles.js"
Cohesion: 0.19
Nodes (14): ARTICLE_HEADER_ALIASES, cleanValue(), findArticle(), findHeaderKey(), fs, NAME_HEADER_ALIASES, normalizeHeader(), parseArticlesBuffer() (+6 more)

### Community 33 - "barcode.js"
Cohesion: 0.15
Nodes (12): decode(), { execFile }, fs, os, parseZbar(), path, run(), fs (+4 more)

### Community 34 - "recognize.js"
Cohesion: 0.15
Nodes (22): applyQtyMark(), applyResults(), assemble(), finishCollecting(), numOrNull(), refineNone(), verifyReadings(), modelName() (+14 more)

### Community 35 - "events/store.js"
Cohesion: 0.47
Nodes (5): addEvent(), fs, path, readAll(), writeAll()

### Community 36 - "actionsGuard.js"
Cohesion: 0.19
Nodes (19): csv(), formatSnapshot(), fs, getState(), isConfigured(), isIgnored(), lastIgnored, listActions() (+11 more)

### Community 37 - "helpersApi.js"
Cohesion: 0.19
Nodes (18): cellLink(), ALL_TIME, getData(), HELPERS_TABS, lev(), linksOf(), load(), matchLenient() (+10 more)

### Community 38 - "groupLinks.js"
Cohesion: 0.20
Nodes (15): execDobavit(), execGruppy(), execObnovitSsylki(), ensureGroupLinksSeeded(), extractInternalGroupId(), fs, path, readGroupLinks() (+7 more)

### Community 39 - "package.json"
Cohesion: 0.12
Nodes (20): dependencies, @anthropic-ai/sdk@^0.116.0, express@^4.19.2, node-cron@^3.0.3, node-telegram-bot-api@^0.66.0, openai@^4.52.0, xlsx@^0.18.5, description (+12 more)

### Community 40 - "assistance.js"
Cohesion: 0.15
Nodes (34): ALLOWED_LANGUAGES, assistanceEventBlockEn(), assistanceEventBlockRu(), buildAssistanceMessage(), generateAssistanceReport(), inRange(), languageLineEn(), languageLineRu() (+26 more)

### Community 41 - "query.js"
Cohesion: 0.28
Nodes (18): execData(), escapeMarkdown(), extractCourseNumbers(), formatByDate(), formatDateRu(), formatKursDetail(), formatKursOverview(), formatMeditations() (+10 more)

### Community 42 - "items-parser.js"
Cohesion: 0.17
Nodes (15): handleTaskMessage(), Anthropic, buildSystemPrompt(), isConfigured, isKnownProject(), looksLikeTaskMessage(), parseTaskMessage(), PROJECT_KEYS (+7 more)

### Community 43 - "tasksSheet.test.js"
Cohesion: 0.12
Nodes (14): A, assert, B, C, D, dir, fs, H (+6 more)

### Community 44 - "ozon-form/index.js"
Cohesion: 0.32
Nodes (13): baliDate(), BODY, fmtBali(), fs, init(), runScheduled(), tick(), path (+5 more)

### Community 45 - "xlsxFill.js"
Cohesion: 0.26
Nodes (17): cellStyle(), crc32(), decodeXml(), entryText(), escXml(), fillTemplate(), find(), locateSheet() (+9 more)

### Community 46 - "generate_verse_image.py"
Cohesion: 0.18
Nodes (4): _draw_tracked(), generate_verse_image(), _layout_content(), _wrap()

### Community 47 - "ПЕРЕДАЧА ПРОЕКТА: афиша Way.One (одна HTML-страница)"
Cohesion: 0.20
Nodes (9): 1. Что это за проект, 2. Технически, 3. НЕЛЬЗЯ трогать (это работает отдельно, сломаешь — сломается бот), 4. Дизайн-правила (уже реализованы в коде — сохраняй), 5. Как добавить язык (только словарём, вёрстку не трогать), 6. Найденные слова с религиозным оттенком (только список, я решаю сама), 7. Текущее состояние работы, 8. ПОЛНЫЙ КОД `public/afisha.html` (+1 more)

### Community 48 - "sundayButtonWhen"
Cohesion: 0.24
Nodes (10): enMissingHeader(), formatPoint24h(), ruBroadcastWord(), ruFewForm(), ruHostPhrase(), ruIsOneForm(), ruMissingHeader(), sundayButtonWhen() (+2 more)

### Community 49 - "zadachi/store.js"
Cohesion: 0.36
Nodes (9): addTask(), buildDatetime(), fs, generateId(), getOpenTasks(), markDone(), path, readAll() (+1 more)

### Community 50 - "proekty/store.js"
Cohesion: 0.43
Nodes (6): fs, getDay(), path, readAll(), toggleItem(), writeAll()

### Community 51 - "proekty/view.js"
Cohesion: 0.27
Nodes (9): execPro(), ALL_ITEMS, isKnownItem(), ITEM_KEYS, SECTIONS, buildProKeyboard(), buildProMessage(), buildProText() (+1 more)

### Community 52 - "helperRoles.js"
Cohesion: 0.44
Nodes (9): clean(), countryCode(), extractRoles(), findLabelRow(), isContinuation(), isRecHeader(), nameOf(), norm() (+1 more)

### Community 53 - "tasksSheet.test.js"
Cohesion: 0.17
Nodes (23): checkTasksSheet(), AccessError, buildMessage(), check(), clean(), COLS, crypto, dueToday() (+15 more)

### Community 54 - "sendParts"
Cohesion: 0.33
Nodes (5): sendParts(), Maitreya — Telegram-бот Елены, Правило для сообщений про Озон (обязательно для любой новой ветки), Списания Ozon: что бот не считает новым, Таблица заданий для Елены

### Community 55 - "Журнал изменений бота Maitreya"
Cohesion: 0.33
Nodes (5): 05.12.2026 — Кнопка «Open the sheet / Открыть таблицу» ведёт в ячейку Host, 10.12.2026 — ACI 9 (Тим): бот видит эфиры, напоминание о вкладке остановлено, 10.12.2026 — «Да, хосты нужны» ведёт и в Анонс, и в календарь; «Ура» снова уходит само, 10.12.2026 — «Ура» в группу только после «да» Елены, Журнал изменений бота Maitreya

### Community 56 - "eventLink"
Cohesion: 0.67
Nodes (4): eventLink(), graphify, colLetters(), sessionRowLink()

### Community 58 - "returnsWatch.test.js"
Cohesion: 0.29
Nodes (5): ago(), assert, mk(), NOW, test

### Community 59 - "translate/store.js"
Cohesion: 0.43
Nodes (7): disable(), enable(), fs, isEnabled(), path, readAll(), writeAll()

### Community 60 - "@anthropic-ai/sdk"
Cohesion: 0.25
Nodes (7): analyzePhoto(), Anthropic, guessMediaType(), KNOWN_AXES, Anthropic, extractPeredachi(), @anthropic-ai/sdk

### Community 61 - "catalog.js"
Cohesion: 0.38
Nodes (5): fs, getCatalog(), path, readCache(), writeCache()

### Community 62 - "classify"
Cohesion: 0.50
Nodes (4): Anthropic, classify(), getClient(), parseClassification()

### Community 63 - "events/extract.js"
Cohesion: 0.15
Nodes (13): FORMATS, PROGRAMS, Anthropic, extractEvent(), buildConfirmationText(), FORMAT_LABELS_RU, formatDateRu(), MONTHS_RU (+5 more)

### Community 65 - "watch.js"
Cohesion: 0.53
Nodes (5): getWatchedGroupIds(), hasCourseMention(), hasDateMention(), hasTimeMention(), looksLikeAnnouncement()

### Community 67 - "trivial.js"
Cohesion: 0.50
Nodes (4): isTrivialMessage(), normalize(), TRIVIAL_PHRASES, TRIVIAL_SET

### Community 68 - "gabarity/format.js"
Cohesion: 0.83
Nodes (3): buildResultText(), cmToMm(), kgToG()

## Knowledge Gaps
- **1 isolated node(s):** `RFC-4180`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 411 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `extractRoles()` connect `helperRoles.js` to `cardButtons.js`, `report.js`, `assistantsSeries.js`?**
  _High betweenness centrality (0.012) - this node is a cross-community bridge._
- **Are the 3 inferred relationships involving `escapeHtml()` (e.g. with `report.js` and `partialDataWarningEn()`) actually correct?**
  _`escapeHtml()` has 3 INFERRED edges - model-reasoned connections that need verification._
- **What connects `RFC-4180` to the rest of the system?**
  _1 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `cardButtons.js` be split into smaller, more focused modules?**
  _Cohesion score 0.05332121487540711 - nodes in this community are weakly interconnected._
- **Why does `escapeHtml()` connect `escapeHtml` to `cardButtons.js`, `assistance.js`, `report.js`, `assistantsSeries.js`, `sundayButtonWhen`, `programNeeds.js`?**
  _High betweenness centrality (0.010) - this node is a cross-community bridge._
- **Should `index.js` be split into smaller, more focused modules?**
  _Cohesion score 0.02967121090617482 - nodes in this community are weakly interconnected._
- **Should `baliDateString` be split into smaller, more focused modules?**
  _Cohesion score 0.06736842105263158 - nodes in this community are weakly interconnected._