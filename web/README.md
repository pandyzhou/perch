# The React front end

The panel's front end rewritten in React, TypeScript (strict), Vite and Tailwind CSS. It looks like the
panel in `static/` and talks to the same API; it is built into `web/dist` and, until the switch over, not
used by the panel: `static/` keeps serving the page, and nothing here is in the image
(`.github/workflows/docker.yml` ignores `web/**`). The switch over (Rust serving `web/dist`, replacing
`__ASSET_VERSION__`) happens once every page is moved, in one go.

Not part of this front end, and not part of the migration: the forms that plugins generate in 创作 (the studio
and simple layouts of the old `static/pagegen.js`, `components.js`, `runners.js`), the 素材库 and the enlarged
view of pictures (`static/library.js`). They have a route and a placeholder here and nothing else; do not move
their logic. The chat page of a chat plugin (`layout: chat`: the old `static/chat.js`, with `markdown.js`, the
chat runner of `runners.js`, `buildbox*` and the pure parts of `pagegen.js` / `components.js`) is being moved,
in batches: see "The chat page" below.

## Developing

```sh
# 1. the mock of the panel (e2e/README.md), on the port the dev server proxies to (MOCK_PORT, default 18080)
node e2e/mock/mock.js static
# 2. the dev server (hot reload), in another terminal
cd web
npm ci
npm run dev           # http://localhost:5173; /api, /p, /v1, /mcp, /assets, /fonts, /guide.html, /buildbox*, /vendor, /mock go to the mock
```

`MOCK_PORT=18081 npm run dev` follows a mock on another port. The mock has no login: it answers every
request as a logged-in user (the shell check puts a stand-in for `fetch` in front of it to try the form).
Fonts come from the mock's `/fonts/` (run `bash e2e/fetch_fonts.sh` once for MiSans).

```sh
npm run typecheck     # tsc --noEmit
npm run lint          # eslint: no `any`, the two rules of hooks
npm test              # Vitest, once (no watching), the logic only: *.test.ts beside the source
npm run build         # web/dist: index.html and ui/<name>-<hash>.js|css
```

The build's asset folder is `ui`, not Vite's `assets`: the panel already serves a plugin's files under
`/assets/`. `index.html` keeps `data-version="__ASSET_VERSION__"` for Rust to replace, the inline script
that sets the theme before the first paint, and the `/fonts/misans.css` link with the font licences.

The pages in the browser, against the mock, as CI does it (after `npm run build`):

```sh
cd e2e
npm ci && bash fetch_fonts.sh
bash web/run_all.sh                                                  # every check below, one line each, then ALL DONE
MOCK_WEB_DIST=../web/dist bash run_check.sh web/cdp_shell.mjs out/web-shell   # or one of them
```

`MOCK_WEB_DIST=<folder>` makes the mock serve the page (`/`, `/index.html`, `/ui/*`) from that folder;
`vendor/`, `guide.html` and the rest still come from `static/`. Without it the mock is unchanged.
`.github/workflows/web.yml` (Front end (React)) runs the four npm scripts and `web/run_all.sh` on a change to
`web/**` or `e2e/**`. It does not hold the image back.

The old page and the new one side by side: see "Comparing with the old page" below.

## Comparing with the old page

A page that moves over must look the same as before. Three tools in `e2e/web/` do the comparing, run from `e2e/`:

- `shoot.mjs` photographs one page, old or new, with the same command (through `run_check.sh`, which starts the mock):
  `bash run_check.sh web/shoot.mjs <out.png> <hash> [options]`, with `MOCK_WEB_DIST=../web/dist` for the new one.
  Options: `--theme light|dark`, `--width`, `--height`, `--full [true|false]` (the whole page, the default),
  `--wait <selector>`, `--eval <expression>` (runs in the page first: open a dialog, click a tab, fill a field),
  `--hide <selector,...>` (visibility:hidden: what differs on each run), `--logged-out` (the login form).
  It waits for the page's data, fonts and pictures, takes the focus out of the fields and the pointer into a corner.
  `MOCK_NOW` fixes the mock's clock and the page's `Date`.
- `pngdiff.mjs` compares two PNGs: `node web/pngdiff.mjs <old.png> <new.png> [--out <folder>] [--tolerance 0-255]`.
  It prints the sizes (and says when they differ), how many pixels differ, and the rectangles they fall in
  (biggest first, 20 at most). With `--out` it writes a crop of each rectangle (old left, new right, a magenta bar
  between) and `diff.png`, the whole page with the differences marked: open them with the Read tool. Exit 0 when
  identical, 1 when not. Its unit tests: `node --test web/pngdiff.test.mjs`.
- `compare.sh` does both for one page: `bash web/compare.sh <name> <hash> [shoot options]`. It photographs the old
  page (no `MOCK_WEB_DIST`) and the new one (`web/dist`, so run `npm run build` first) into
  `out/compare/<name>-old.png` and `-new.png`, then runs pngdiff into `out/compare/<name>-diff/`. The mock's
  switches (`MOCK_CHAT=1`, `MOCK_MACHINES=3`, ...) are passed on from your environment; `MOCK_NOW` is the same for
  both photographs (default: 2026-12-15 10:00 in Beijing).

Moving a page, then: for every state worth showing (the page empty and with data, each theme, a dialog open, a
row selected, a narrow window with `--width 390`) run `compare.sh` and read the crops. The aim is `IDENTICAL`.
What is left either gets fixed, or is listed in the report with its reason (a pixel of anti-aliasing is
not one: edges of rotated shapes can differ by a few pixels, with colour differences under about 30; judge those
with `--tolerance 30`, and say so). Things that change on every run belong under `--hide`, not in the
tolerance. Examples:

```sh
bash web/compare.sh top dashboard --height 190 --full false        # the top bar, zigzag and tabs
bash web/compare.sh login dashboard --logged-out --theme dark       # the login form
MOCK_MACHINES=2 bash web/compare.sh config config --eval "document.querySelector('#btn-add-cand').click()"
```

## Modules checked on their own

Four parts of the old front end moved as modules first (the chat page uses all of them now). Each has a check that needs no mock panel of the pool: the Markdown and build box ones serve their own page, the other two start
their own mocks (ports 18096 to 18098); each loads the old script and the new module side by side and compares them.
`e2e/web/run_all.sh` builds the four modules itself (`npx vite build --config vite.md.config.ts`, `vite.buildbox.config.ts`,
`vite.chatrunner.config.ts` and `vite.page.config.ts` in `web/`, into `e2e/out/md-dist`, `buildbox-dist`, `chatrunner-dist` and `page-dist`;
it stops with an error when a build fails) and runs the checks with the others:

- `lib/markdown/`, `e2e/web/cdp_markdown.mjs`: the Markdown renderer, `stream()` and the code highlighter, every assertion of the old
  `e2e/cdp_markdown.mjs`, then both rendered over the same and random texts and the DOM trees compared node by node. Alone:
  `cd web && npx vite build --config vite.md.config.ts`, then `cd e2e && node web/cdp_markdown.mjs [out-dir]`.
  This is the one place where the new renderer deliberately differs from the old one: a list line that starts with a tab (`"\t- a"`) made the old one throw a `TypeError`; the new one renders the text as if its tabs were expanded first.
- `lib/buildbox/`, `e2e/web/cdp_buildbox.mjs`: the build box's parent side, old and new run the same scenarios in two frames and the
  records are compared; the sandbox's attributes and what `build.js` can reach. Alone: `npx vite build --config vite.buildbox.config.ts`
  in `web/`, then `node web/cdp_buildbox.mjs [out-dir]` in `e2e/`.
- `lib/chat/`, `e2e/web/cdp_chatrunner.mjs`: the chat runner (`createChatRunner(page)`, the old `PageRunners['openai-chat']`), old and new run
  one script of steps against two mocks, and the requests, the answers and what the handlers were given are compared. Alone: `npx vite build
  --config vite.chatrunner.config.ts` in `web/`, then `node web/cdp_chatrunner.mjs [out-dir]` in `e2e/`.
- `lib/page/`, `e2e/web/cdp_pagecore.mjs`: the page definition and the values of a form (`normalizePage`, `modeInputs`, `loadForm`, `machineList`,
  `formLayout` ...), old and new compared over the plugins of the mock, handwritten and generated definitions. Alone: `npx vite build --config
  vite.page.config.ts` in `web/`, then `node web/cdp_pagecore.mjs [out-dir]` in `e2e/`.
  The two Vite configs are in `tsconfig.json`'s `include`, like the other two.

## Layout

```
web/
  index.html            the page: data-version placeholder, theme script, fonts
  vite.config.ts        React + Tailwind plugins, assetsDir "ui", the dev proxy
  vite.md.config.ts, vite.buildbox.config.ts, vite.chatrunner.config.ts, vite.page.config.ts   builds of the four modules above for their checks only (into ../e2e/out/), not the page
  eslint.config.js, tsconfig.json
  src/
    main.tsx            starts the theme and the router, renders <App/>, puts window.__cg out for the checks (`chat.controller(id)`: a chat page's controller)
    App.tsx             #login-view / #app-view, the login form, the shell (top bar, zigzag, tabs, sections)
    router.ts           the hash router: parseHash, formatHash, resolveCreateSub, navigate, useRoute
    api/client.ts       api() and apiRaw(): JSON, the panel's `error` text, a 401 goes to the login form
    api/types.ts        the shapes of what the API and the event stream answer (add to it per page)
    store/panel.ts      zustand: account, status, usage, settings, plugins, machines ..., toast(), setSaveState()
    store/session.ts    boot (GET /api/me), login, logout, refreshAll (the requests behind the pages)
    store/stream.ts     the event stream: hello, the version check and reload, reconnecting
    store/events.ts     what each event does to the store, and onStreamEvent() for the pages
    store/dialogs.ts    confirmDialog() / promptDialog(): the old memConfirm / memPrompt, as promises
    store/accounts.ts   what pages do with accounts: accApi(), accountName(), selectAccount(), manageAccount(), addAccount()
    store/config.ts     the task settings (抢机): load, the edits, `taskSaver` (the autosave of PUT /api/config)
    store/logs.ts       the live log: loadLogs(), the `log` event, 清屏, the reset when the server restarts
    store/plugins.ts    the installed plugins and the held machines with their deployments: loadPlugins() / loadMachines() (one request for
                        callers that ask together, `again` for a new one), ...Soon() after a change, machineCurrent(), the instance / agent / plugins events
    store/probe.ts      the monitoring probe's view per account (loadProbe(), the probe and probe_state events) and its settings (loadProbeSettings() once per login, saveProbeSettings(), `probeCfg`, `monSel`): 机器监控 and the live GPU memory read it
    store/trend.ts      the 历史趋势 dialog's open state (`showTrend()`, `closeTrend()`) and what the old page kept for the whole visit: the range and the curves switched off; closes with the login
    store/notices.ts    the notice after a grab: what the status brings (a new machine gets one, a released one loses its), dismissNotice()
    store/usage.ts      setUsageInterval(mins) / refreshUsage(): the 状态 page's 余额自动刷新 and 刷新余额
    store/pluginDialogs.ts  openDeployDialog(account, session, preselect?), askRedeploy(), openLogDialog(), openSettingsDialog(id): dialogs the 插件 page and other pages open
    store/grab.ts       startGrab() / stopGrab(): 开始抢机 / 停止抢机 for every account
    store/exec.ts       what the 终端 tab keeps (`execs`, `termSel`, `termEpoch`): loadExec(), the machine picked, the exec_* events
    api/types/          the longer API shapes, one file per page (chat.ts, config.ts, credentials.ts, exec.ts, mcp.ts, openai.ts, plugins.ts), re-exported by api/types.ts; chat.ts re-exports the conversation shapes of lib/chat/types.ts and has the `chat` event
    ui/                 Button, Card (CardHead, CardTitle), Badge (PhaseBadge), Field (Input, Select, Textarea, FileInput, Checkbox,
                        Radio, InlineLabel), Modal, Topbar, Tabs, Zigzag, BgShapes, ThemeToggle, Toast, and the
                        shared parts below (Row, Sub, Note, ModalMessage, Output, Snip, CopyButton, StateTag, Grid, Steps, DialogHost,
                        Dropdown, NumberInput, Table, LogBox, MachinePicker, Meter, Tag / KindTag / Chip, LinkButton, Callout, ProblemList, InlineSelect)
    pages/<tab>/        one folder per tab, one placeholder component each (Placeholder.tsx, TabSection.tsx)
    pages/dashboard/    the 状态 page, first part: AccountsCard (the account blocks, the interval of the balance query, 刷新余额, + 添加账号), HeldCard
                        (a block per held machine: facts, plugins, 显存, the buttons), actions.ts (释放机器, 保活, 仅从面板移除); MonitorCard (机器监控: the settings, the picker, the tiles with their charts, the table, the install-code dialog), MonitorTile / MonitorTable, monitorActions.ts (安装探针, 停止监控, 监控其他机器), trend.ts (`openTrend()`: the shown machine's account and machine go to `showTrend()` of `store/trend.ts`), TrendDialog.tsx (the 历史趋势 dialog and `TrendHost`, which the card mounts: the chart is SVG drawn by hand, the legend, the pointer and keys, the table, 删除监控数据, the refresh timer)
    pages/create/       CreatePage (sub-navigation with the dots of the deployments; keeps a chat page mounted after it was shown), PluginsPage, PluginFormPage (the chat page of a
                        chat plugin, else the placeholder of the other plugins' forms, which are not moved), LibraryPage (placeholder), MachineBar.tsx (the machine bar of a plugin page without
                        an interface of its own: `MachineBar` the picker and the state, `MachineNote` the note under the head; `MachineBarPage` is what it asks of a page object; the branch of
                        a plugin with its own interface, a row per machine and the hint, is not moved)
    pages/create/chat/  the chat page (see "The chat page" below): ChatPage, ChatList (with RenameInput), ChatHead, Thread, UserMessage, AssistantMessage, Composer, Menu (the open ⋯ menu,
                        state in menuState.ts), controller.ts (one controller per chat plugin), storage.ts (the keys of the old page), styles.ts (the plain buttons);
                        F3b: MsgActions.tsx (the buttons under the messages and the edit form: ActBtn, FootActions, UserActions, EditForm); F3c: extras.ts (the actions: pictures, saving, system prompt, presets, parameters, the panel), PicTools / AttachRow (the picture buttons with paste and drop, the thumbnails), Drawer / SystemPanel / ParamsPanel (the panel over the thread), Chips (the presets of the empty state)
    pages/create/form/  PageForm (the form of a plugin's mode, drawn from `formLayout`: hint, basic inputs, groups, the 高级设置 details with the reset button), NumberField (number and its slider, and HelpLine) and ToggleField; only `number` and `toggle` are drawn, another type says 「这一种输入还没有迁移」 (`data-part="input-pending"`); the chat page's 参数 uses it, other plugins' pages are to
    pages/create/plugins/  the 插件 page's parts: MachinesCard (MachineBlock, InstanceRow), PluginsCard (PluginCard), TokensCard, the dialogs
                        (DeployDialog, RedeployDialog, LogDialog, EditorDialog, PluginDialogHost), GrabNotices, actions.ts (what the buttons send), and
                        settings.ts / editor.ts: openPluginSettings(id) (opens SettingsDialog, with SettingField per setting) and openPluginEditor(id, at?) (loads the file list and
                        plugin.yaml, opens EditorDialog: the files, the text box with its line numbers, saving, the problems; resolves when the first file is on screen). 试运行 is a button that says it is not moved over
    lib/markdown/       the Markdown renderer and code highlighter as a module of its own (the old static/markdown.js), checked against the old one node by
                        node (see "Modules checked on their own" below); the chat page draws with it and imports `markdown.css` (the styles of what it renders, `.chat-md`)
    lib/buildbox/       the build box's parent side as a module of its own (the `BuildBox` of static/runners.js), checked the same way; no page uses it yet (the chat runner does, for build.js)
    lib/chat/           the chat runner `createChatRunner(page)` (the old `PageRunners['openai-chat']`: caps, list, load, patch, remove, send, regenerate, edit, follow, stop, presets, options)
                        and its types (the conversation, messages, versions, caps, the SSE events); the controller makes it
    lib/page/           the page definition and the values of a form as pure functions (`normalizePage`, `modeInputs`, `defaultIn`, `loadForm`, `machineList`, `formLayout` ...)
    lib/                chatextras.ts (the box's pictures, the system prompt and the parameters: the limits and the words of the checks, `planFiles`, the preset in use, `mergeParams` / `resetValues`, the number input's look),
                        chatactions.ts (the messages' actions: the questions and the toasts, how many messages come after one, the versions' switcher, what a switch / a delete / an edit does to the conversation, the edit form's state and the bodies of regenerate and edit),
                        chatview.ts (the chat page's logic: the numbers and times, the day groups, the thinking block's split and words, the facts of an answer, the header's context line,
                        the thinking control, the hint line, whether 发送 can be pressed, the signature a reload compares), chatsend.ts (what a send and its answer do with the data: `applyStart`, `newConvFrom`, the pieces of an answer, which answer runs, the request's body, the options' context, what 发送 asks of the state), machinebar.ts (the machine bar's words: the picker's entries, the state,
                        the note and its deploy button),
                        cx() for class names, format.ts (fmtTime, fmtDuration, fmtNear, fmtNum, fmtHours), theme.ts,
                        busy.ts (useBusy), clipboard.ts (copyText), errors.ts (errorText), phase.ts (phaseText),
                        autosave.ts (Autosaver), candidates.ts (the candidate rows), usage.ts (usageLine, grabText),
                        grab.ts (who 开始抢机 starts, its words), logs.ts (mergeLogs), taskconfig.ts (the settings as a form),
                        useNow.ts (a clock for a countdown), machines.ts (the held machines of all accounts, machineKey, accountTag),
                        monitor.ts (the 机器监控 card's logic: the machines it lists, the one shown, online or not, the state tag and its words, the tiles, the bars, the table rows), spark.ts (the geometry of a tile's chart),
                        trend.ts (the 历史趋势 dialog's logic: the ranges and their ticks and refresh times, the words, the chart's geometry, the points of each curve with its breaks, the pointer's nearest bucket, the table rows),
                        terminal.ts (the 终端 tab's logic: the machine, the runs and their events, the state words, the history),
                        plugins.ts (why a plugin cannot be deployed, the GPU memory figures, the words of a deployment, the deploy dialog's sums,
                        the install answers sorted, the dots), probe.ts (the live GPU memory, the probe events), instances.ts (the instance / agent
                        events), notices.ts (who gets a notice after a grab), tokens.ts, pluginLog.ts,
                        held.ts (the 状态 page's words: a held machine's facts and keep-alive, its plugins, 显存, the interval options, the balance's line),
                        pluginSettings.ts (the settings dialog: what a field starts with, what it sends, the refusals, 恢复默认),
                        pluginEditor.ts (the editor of a plugin's files: where a line starts as JavaScript counts, U+2028 / U+2029, "line:column" to a selection, Tab, the check of a script before it is
                        saved, the words), buildboxSetup.ts (setupBuildBox(): the build box at its versioned addresses, from the page's `data-version`; call it before using the build box)
    styles/app.css      Tailwind entry, the theme variables, the few pieces of plain CSS
```

## Shared parts

What a page uses from the old `app.js` helpers; use these, do not write another:

| Old | New | Use |
| --- | --- | --- |
| `withBusy(btn, fn)` | `useBusy()` in `lib/busy.ts` | `const { busy, run } = useBusy();` then `<Button disabled={busy} onClick={() => { void run(async () => ...) }}>`: disabled while it runs, a failure is an error toast with its message. One hook per button. `withBusy(setBusy, fn)` is the same without a hook. |
| `memConfirm` | `confirmDialog(message, { okText, cancelText, danger })` in `store/dialogs.ts` | `if (!(await confirmDialog('...'))) return;`: resolves true / false (取消, Escape, a click on the veil). Drawn by `<DialogHost/>` (mounted once in `App`). |
| `memPrompt` | `promptDialog(title, { value, placeholder, okText, maxLength, message, type })` | resolves the trimmed text or `null`; an empty field keeps the dialog open. |
| `openModal` | `<Modal title onClose>` (`ui/Modal.tsx`) | a dialog of the page's own: put a `<form onSubmit>` inside, `<ModalMessage>` for the words, `<Row end>` for the buttons. Only the top dialog takes Escape and Tab. |
| `copyText` + `.copy-btn` | `copyText(text)` in `lib/clipboard.ts`, `<CopyButton text={...}/>` | the small 复制 button (`text` may be a function); `data-copy` and other props go to the button. |
| `.snip`, `.output`, `.output.code` | `<Snip text id copyTarget wrap tightOnPhone/>`, `<Output code wrap/>` | a code block with its 复制 button; `wrap={false}` keeps lines whole and scrolls sideways. |
| `.row`, `label.inline`, `h3.sub`, `p.muted` | `<Row end bottom flush>`, `<InlineLabel>`, `<Sub>`, `<Note small bare>` | the line of controls (`end` at the right, `bottom` lined up at the lower edge, `flush` without the 12 px above), the checkbox or radio with its words, the card's small heading, a paragraph in the secondary colour (the reset took the browser's 1 em margins away; `Note` puts them back, `bare` leaves them out). |
| `label` + `input` / `textarea` / `input[type=file]` | `<Field label="..."><Input/></Field>` (also `<Textarea/>`, `<FileInput/>`) | a label above its control; `FileInput` is the file chooser (paper ground, honey 选择文件 button; empty it with a `ref`: `ref.current.value = ''`), `Textarea` the monospace box. |
| `.grid.two`, `ol.steps` | `<Grid>`, `<Steps items={[...]}/>` | cards side by side (columns of at least 360 px, one on a phone; the second card gets the other ornaments), and the numbered list with coral numbers. |
| `phaseText(status)` | `phaseText()` in `lib/phase.ts` | what an account does, in words (空闲, 已持有 2 台机器 · 保活中 ...), for the titles of the account chips. |
| `selectAccount`, `manageAccount`, `addAccount` | `store/accounts.ts` | `manageAccount(id)` opens the 账号 tab on an account (the 状态 page's 「登录与凭证」), `addAccount()` is the prompt and POST of 「+ 添加账号」, `selectAccount(id)` changes `current` (the 账号 tab loads that account's login when `current` changes, whoever changed it). |
| `.mon-state` | `<StateTag kind="ok">` (also `running`, `err`) | a small state word in a frame. |
| `enhanceSelect(sel)` (`.mem-select`) | `<Dropdown options value onChange/>` in `ui/Dropdown.tsx` | the themed dropdown: `options` is `[{ value, label, desc? }]`, `onChange(value)` only when another entry was taken. Keys as the old one (arrows open and move, Enter / Space open or take, Escape closes, Tab closes and moves on; no jumping to a letter, the old one had none), a press outside closes, the focus goes back to the button. No hidden native `<select>`: a check reads the list (`[data-part=select-list] li`). An open one raises its card (`has-[[data-open=true]]:z-15` in `cardClass`). `ui/openLayers.ts` makes one list the open one (and a popover close the lists). |
| `scheduleSave`, `flushSave`, `setSaveState` | `Autosaver` in `lib/autosave.ts` | `new Autosaver({ collect, save, note, failed })`; `schedule(delay)` after an edit (0 for a toggle or a dropdown, 200 when a number field is left), `markDirty()` while typing, `flush()` before something that needs the saved state (开始抢机, a reload for a new version: `registerFlush(() => saver.flush())`), `leave(send)` for `beforeunload` (false = not valid: ask the browser to warn), `busy` = what the server holds must not replace what the page holds (a load is dropped then). The note goes through `setSaveState` to the top bar. A page makes its saver in its store file (`store/config.ts`) and registers the flush and `beforeunload` in an effect. |
| `input[type=number]` | `<NumberInput onCommit/>` | a number field without spin buttons; `onChange` is every key, `onCommit` the browser's `change` (the field was left). |
| `.cand-table` | `<Table>`, `<Th>` | the framed table with its ink head; the rows and the phone layout (`max-[640px]:` blocks) are the page's own (`pages/config/CandidateTable.tsx`). |
| `.badge.<phase>` | `<PhaseBadge phase compact>` (also `<Badge phase>`) | the state of an account (`grabbing`, `holding`, else plain); `compact` is the small one inside an account's block. |
| `.log-box`, `.log-line` | `<LogBox lines accounts follow shownKey/>`, `<LogLine/>` | the live log: levels (warn / error wash, success bar), the account tag when there are several accounts, kept at its end while `follow` (when a line comes, the accounts change, `shownKey` changes: a hidden box does not scroll). |
| `.mon-machines` (`.mon-machine`) | `<MachinePicker items onPick hidden id/>` in `ui/MachinePicker.tsx` | the row of machine buttons: `items` is `[{ key, label?, name, tag?, active, dot?: 'on' \| 'off' \| 'idle', title? }]` (the model first, the session name in small print, a tag for the account or 外部, a dot before them); `onPick(key)`; `hidden` keeps the row in the page without showing it (the 终端 tab shows it from two machines on). The 状态 page's 机器监控 uses the same one (`label` makes the row a group with a name). Buttons: `[data-part=machine]` with `aria-pressed`, `data-key`; the dot `[data-part=machine-dot][data-dot]`. |
| `.inline-select` + `.mem-select` | `Labelled` in `pages/terminal/TerminalPage.tsx` (a word, then a fixed-width `<Dropdown>` with a slim button) | the old page's native selects there were themed dropdowns too (`enhanceSelect`), so they are `Dropdown`s here; the id of the old `<select>` is on the dropdown's button, its text is `#id [data-part=select-label]`. |
| `.modal-wide`, `.modal-scroll`, `.lg-modal` | `<Modal wide xwide upright scroll header initialFocus>` | `wide` is 780 px, `xwide` 960, `upright` takes the tilt away, `scroll` (upright too) scrolls inside when taller than the window, `header` replaces the title (a title with a button beside it), `initialFocus(box)` says what takes the focus first. |
| `.gen-tag`, `.pl-kind`, `.held-acc` | `<Tag tone>`, `<KindTag kind>{word}</KindTag>`, `<Chip>` | the small framed word (white, or coral / blue / mint), the tag of a plugin's kind (生图 coral, 对话 blue, 语音 mint), the frame after a name (an account, 内置; empty it takes no room). |
| `.meter` | `<Meter width level busy hidden/>` | the 12 px bar: `level` `warn` / `crit` colours the track and the fill, `busy` is a step without a figure (the stripes move, `.cg-busy` in `app.css`); it has no `flex` of its own. Fill: `[data-part=meter-fill]`, the level in `data-level`. |
| `.btn-link` | `<LinkButton href ...>` | a link that looks like a small button (an export, the guide). |
| `.gen-note` | `<Callout error>` | the honey strip (coral with `error`) with words on the left and what to do on the right; it has no margin of its own. |
| `plugProblemsDialog`, `ul.pl-problems` | `problemsDialog(title, error, problems)` in `store/dialogs.ts`, `<ProblemList problems/>` | the dialog for an install or save the panel refused with the places in the files (resolves when closed); the list alone (a plugin's card shows it too). |
| `.inline-select` | `<InlineSelect text width>` (`ui/InlineSelect.tsx`) | a word, then a `Dropdown` of a fixed width with a slim button (the 终端 tab's and the deploy dialog's). |
| `loadPlugins`, `loadMachines`, `machineCurrent`, `enabledPlugins`, `pluginById`, `machineOf`, `plugBlocker`, `plugVram`, `liveVram` | `store/plugins.ts`, `lib/plugins.ts`, `lib/probe.ts` | the plugins and the machines in the store (`plugins`, `machines`, `probe`), what the pages ask of them; `openDeployDialog(account, session, preselect?)` in `store/pluginDialogs.ts` is what the 状态 page's 部署插件 calls (the notice after a grab does too). |
| `renderMonitor`, `monMachines`, `tileDefs`, `drawSpark`, `renderMonTable` | `pages/dashboard/MonitorCard.tsx`, `lib/monitor.ts`, `lib/spark.ts` | the 状态 page's third card: the logic (which machines, which one is shown, online or not, the words of the state, the tiles and bars, the table's rows) is in `lib/monitor.ts` and the chart's geometry in `lib/spark.ts`, both with tests; `MonitorTile.tsx` draws a tile and its chart (SVG, the nodes as the old `drawSpark` made them), the settings are in `store/probe.ts`. The card ticks with `useNow()`. |
| `renderMachines`, `machineBlock`, `renderOverview`, `accountBlock` | `pages/dashboard/HeldCard.tsx`, `AccountsCard.tsx` | the 状态 page's two cards; the words are in `lib/held.ts` (`heldFacts`, `heldPlugins`, `vramText`, `intervalOptions`, `usageMeta`), the buttons' requests in `pages/dashboard/actions.ts`, the balance requests in `store/usage.ts`. The held machine's block is the page's own (the 插件 page's block is another one). |
| `edLineStarts`, `edHiddenBreak`, `edCheckScript`, `edBuildFile`, `plugEditor` | `lib/pluginEditor.ts`, `pages/create/plugins/EditorDialog.tsx`, `openPluginEditor` | the editor of a plugin's files; `<Modal label>` names a dialog beyond its title and a text box with `data-keep-tab` keeps the Tab key for itself (the Modal's focus trap leaves it alone) |
| `BuildBox.config.frameUrl = '/buildbox.html' + v` (pagegen.js) | `setupBuildBox()` in `lib/buildboxSetup.ts` | the build box at its versioned addresses (`?v=` of the page's `data-version`; none for the server's placeholder); returns `getBuildBox()`: the editor calls it before `check`, the chat page is to call it |
| `candLabel`, `candidatesFor`, `usageLine`, `grabText` | `lib/candidates.ts`, `lib/usage.ts` | the rows' words and ownership (a row without an account is the default account's), an account's compute-unit line, its grab line (pass `Date.now()` and tick with `useNow()`). |
| `machineBar(page)` (components.js, the branch without an interface of its own) | `<MachineBar page machineKey fit/>` and `<MachineNote page machineKey className/>` in `pages/create/MachineBar.tsx`, the words in `lib/machinebar.ts` | the machine picker of a plugin's page with the state tag, and the note under the card's head (not deployed here, deploying with a bar, failed, disconnected, settings changed, released, no machines; a button to deploy). `page` is a `MachineBarPage` (the old page object's `plugin`, `spec.deploy_hint`, `pluginName`, `webUiTitle`, `machines`, `machineKey`, `selectMachine`, `deploy`, `deployOn`, `variants`, `autoVariant`, `blocker`); `machineKey` makes it draw again when another machine is picked; `fit` is one line on a phone (the chat card). The picker is `[data-part=machine]` around a `Dropdown`, the state `[data-part=state]`, the note `[data-part=machine-note]`, its button `[data-part=deploy]`. |

Things the old style sheet did by accident are copied on purpose where the pixels need it, with a comment (for instance `api/TokenTable.tsx`).
`Button` has `small`, `tiny` and `compact` (10 by 4 px with a 3 px shadow at rest: the buttons of a deployment's row); a rule of the old sheet that lost to `button.small` is not copied (the 展开 button is a plain small one). `Row` keeps its 14 px gap: a row with another gap is a plain `div`.
A button's text size comes from `small` or not, not from the base: do not give a button another `text-[..]`. `tiny` (with `small`) is the ↑ ↓ ✕ of a table row: 3 px shadow, which a disabled one keeps (as in the old sheet).

## Conventions

- **Addresses.** The hash is the old panel's: `#dashboard #create #terminal #config #credentials #mcp #api
  #settings`, and in 创作 `#create/<plugin id>`, `#library`, `#plugins` (`#create/library` and
  `#create/plugins` are accepted as well, as are the old `#gen`, `#gallery`, `#comfy`). A click replaces the
  hash (no history entries), an edited address is followed, an unknown or empty one changes nothing (the 状态
  page at first). `useRoute()` and `navigate()` are in `router.ts`; the 创作 page resolves its sub-page from
  the address, else the one shown last in this browser tab (`sessionStorage`), else the first.
- **Every tab stays mounted.** The sections are all in the page and the inactive ones are `hidden`, as in the
  old panel, so a page keeps what it holds when the tab changes.
- **Keep the old `id`s, `data-*` and `aria-*`.** `#login-form`, `#login-error`, `#btn-logout`,
  `nav.tabs button[data-tab]`, `#tab-<name>`, `#cli-version`, `#save-state`, `#create-sub [data-sub]` ... A
  page that moves over keeps the ones its old markup had, so that checks and the old ones can be compared.
  Where the old page was found by a class only, add `data-part="..."`. Move over with the words too: the
  interface text is copied from the old page, in Chinese; comments are in English.
- **State.** Everything several pages share is in `store/panel.ts` (names as in `state` of `static/app.js`),
  filled by `refreshAll()` and kept by the stream. A page that needs another event adds a case to
  `applyEvent` (or listens with `onStreamEvent`), and its type to `api/types.ts`. No polling: events say
  what changed. `window.__cg` has `store` (the zustand hook), `router`, `api`, `accounts` (`manageAccount`, `addAccount`) and `plugins` (`openDeployDialog`, `openPluginSettings`, `openPluginEditor`) and `chat` (`controller(pluginId)`: a chat page's controller, whose `page.conversation()` and `page.caps()` are the old page object's) for the checks.
- **Styles.** Tailwind utilities written per component, not `style.css` moved over. The colours are CSS
  variables that change with the theme (`:root` and `:root[data-theme="dark"]` in `styles/app.css`),
  mapped to Tailwind colours (`bg-paper`, `text-ink`, `border-ink`, `shadow-hard`), so `dark:` is not
  needed. The dark theme is `<html data-theme="dark">`, `localStorage` key `cg-theme`, set by
  `lib/theme.ts` and, before the first paint, by the script in `index.html`. What utilities cannot say
  (zigzag, dot grid, clip-path ornaments, keyframes) is plain CSS in `app.css` with a comment. Pseudo-elements
  of the old CSS were content-box (its `*` rule does not reach them): use `before:box-content`. Tailwind's
  `text-xs` also sets a line height; the old `.small` did not: use `text-[12px]`.
- **Dependencies.** Runtime: `react`, `react-dom`, `zustand`. No component library, no icon library. Anything
  else is asked for first. `package-lock.json` is committed; `typescript` stays at 6.0.x until
  typescript-eslint supports 7.
- **Checks.** Logic gets a `*.test.ts` beside it (Vitest, node environment, no DOM). A page's browser check
  goes in `e2e/web/`, written like the old ones (`browser()` of `cdplib.mjs`, `check(name, ok, detail)`,
  a last line `ALL PASS`), reads `window.__cg.store`, and is added to `e2e/web/run_all.sh`, which `.github/workflows/web.yml` runs.
  `e2e/web/checklib.mjs` has the shared pieces: `checks()` (the results and the summary line), `untilFn(ev)`, and `pageSetup()`
  (theme, a record of the requests in `window.__reqs`, `window.__fail` / sessionStorage `cg-fail` to make a request fail on purpose).
  Elements are found by id, role (`[role=dialog]`) and `data-part`, not by the old classes. The checks so far: `cdp_shell.mjs`, `cdp_credentials.mjs` (the 账号 tab; the mock lacks most of the account login API, so it plays that part with a stand-in for `fetch` in the page; a check that opens the page many times must close the event streams of the pages it leaves, see `open()` there: a browser holds six connections per host), `cdp_mcp.mjs`,
  `cdp_apitab.mjs` (the old `e2e/cdp_apitab.mjs` moved over; what it checked on the 插件 page stays with that page),
  `cdp_grab.mjs` (the 抢机 tab: the old `e2e/cdp_grab.mjs` and the 抢机 assertion of `cdp_overview.mjs` moved over, then the rows, the 「i」 popover, the dropdown with real keys and mouse, the autosave notes, the number fields, the events, the live log; the 状态 half of the old check stays with that page), `cdp_terminal.mjs` (the 终端 tab: the old `cdp_overview.mjs` assertions about it moved over, then the empty state, the picker and the output each machine keeps, 执行 of Python and Shell with the request's body, Ctrl+Enter, the state tag and the buttons while a run goes, the exec_* events, 停止等待, 重启内核, 清空输出, the history and a machine given back. The mock runs a run to its end at once and lacks the cancel and the kernel restart, so the check plays the machine's side with a stand-in for `fetch` in the page (`window.__sim`) and feeds the events through the mock's `/mock/push`). `cdp_plugins.mjs` (the 创作 › 插件 page: the old `e2e/cdp_plugins.mjs` (deploy dialog, install, enable, delete, built-in update, tokens), the 插件 page's part of `cdp_overview.mjs` and the notice and live-memory parts of `cdp_deployflow.mjs` moved over, then every state of a machine block and a deployment row, the agent's events, the probe's samples, the log, deploy and redeploy dialogs, the cards, the dots, the notice for a second account and a released machine; the mock lacks a failing deploy, a long log and a release, so the check plays them with `window.__fail`, a stand-in for the log request and a pushed status event; the settings dialog is in the same check: the old assertions, then every state of it, a failing save played with `window.__fail`, a pattern and a type the mock lacks set in the page's store; the 额外模型 setting says it is not moved over; the editor is the last part of it: the old assertions of `cdp_plugins.mjs` and `cdp_t6.mjs` (not the 试运行 dialog), then the opening (a file at a line and a column), the keys, a failing read and save played with `window.__fail`, the build box at its versioned addresses (the page's `data-version` is set for it), a problem of another file; the check empties `window.__reqs` when it is done with the editor, because its file DELETEs would count as a plugin's delete in the checks after it),
  `cdp_dashboard.mjs` (the 状态 tab, first part: the old `e2e/cdp_overview.mjs` (account blocks, held machines with their 插件 line), `e2e/cdp_deployflow.mjs` (部署插件 on every machine, the plugins' states, 实际占用), the last case of `e2e/cdp_grab.mjs` and the agent case of `e2e/cdp_flow.mjs` moved over, then every state of the two cards: loading, nothing, one account and several, each phase and the grab line, each balance reading, the interval and its saving, 刷新余额 (one account failing), 添加账号, each keep-alive state, the clock, the plugins of a machine in every state, the memory following the probe, the buttons with their questions, busy states and failures, events, no polling. The mock lacks a status event after a keep-alive switch and a failing release, so the check plays the status event from GET /api/status and fails requests with `window.__fail`; a slow answer is `window.__slow = { re, ms }`, set in the page by the check. then the 机器监控 card, which the old checks did not cover (every state of its head and body, the settings, the picker, the tiles with their bars and the exact path data of the charts, the pointer and the keys on a chart, the table, the three buttons with their questions, busy states and failures, the events; the page's `Date.now()` is held still for that part, and the mock lacks /probe/stop and /probe/external, which the check answers with `window.__stub`; `window.__hold` / `window.__release` keep a request back); then the 历史趋势 dialog (opening and closing by the button, Escape and the veil; every range with its request, timer and chart, every node of the svg worked out again in the check; the legend, the pointer and the keys, the table, the machines, 删除监控数据 with its question, busy state and failure; no data, a failing request, answers that come late, the other account, no machine, the phone, the login going away; the answers of the metrics request are fixed ones set with `window.__stub`, and the dialog's timers are recorded in `window.__iv` and fired by the check instead of waited for). A check does not wait a fixed time before asserting: it waits for the state with `until`), and `cdp_markdown.mjs` / `cdp_buildbox.mjs` (the two modules above, no mock panel),
  `cdp_chat.mjs` (the chat page, first batch: the old `e2e/cdp_chat_a.mjs` (list, header, thread, composer, live updates) and the machine picker assertion of `e2e/cdp_machines.mjs` moved over, then every state the old ones did not play: the list loading, empty, without a match, paged, the day groups and times at a held clock; the rename and the delete with their questions, refusals and a 404; a conversation changed or deleted in another tab; the machine bar and the box with the plugin not running, deploying, failed, disconnected, settings changed, the machine released, no machines, machines not known, another machine picked and a deploy from the bar; the model information late, failed and tried again; the phone's drawer; what the page keeps when it is left; no polling; every button of a part not moved over. It sets fields with the native setter (React tracks the value: a plain `input.value = ...` would hide the change), puts a stand-in for `fetch` in front of the page (`window.__stub`, `window.__hold` / `__release`, sessionStorage `cg-hold`) for what the mock cannot do, and creates conversations in a second browser through the API where that is simpler than playing them). Second batch (sending): the rest of the old check (sections 3 to 6, the level a send carries, Enter that sends, the thread that follows the stream and 「↓ 最新」, a second tab that follows a running answer), then the box and the button between the click and the `start`, a failing build.js and a refused request, a stop that is refused or comes too late, the errors a model can end an answer in, a stream that is cut or a gen that is gone, `sync`, reasoning and text taking turns, the thinking timer (the page's `Date.now()` is moved on instead of waited for), one redraw per frame and only of the answer that grew (a MutationObserver on the list, the header, the box and the other messages; a count of the controller's `views.get` calls), the usage and speed line, the first message of a new conversation (`newSystem`, `newParams`), the composer's pictures (`attach` is set in the state), two answers at once, an answer while the reader is in another conversation, in 新对话 or on another page, and the login going away (the page's intervals are recorded in `window.__iv`). An event stream the check drives itself is a stub with `sse: true` (`window.__live[i].emit(name, data)`, `.end()`, `.fail()`).
  `cdp_chatextras.mjs` (the chat page's F3c: the old `e2e/cdp_chat_c.mjs` sections 1 to 7 and 9 moved over (the 素材库 picker and 「拿去对话」 are not: they are not moved), then the picture row (a spinner, the state without the `File`, a failing upload, a picture taken out while it uploads, the limits of number and size, kinds, paste and drop with the dashed frame, no vision, what stays when the tab is left), the system prompt (saving at 800 ms, at once on closing, on changing the conversation and on `beforeunload`; a save that fails, a 404; the box that has the focus left alone by a reload), the presets (every step with its questions and refusals, the list loading, failing, empty), the chips, the parameters (every input, `when`, a slider, a field typed into, 恢复默认, per conversation, a new conversation's values) and the form of other specs (groups, checklists, four columns, the advanced section, an input type that has not moved), the layout on a phone, a login that goes. The pictures are made in the page (a canvas, bytes): no file of the disk is read. The mock cannot hold or fail a chosen request: the check puts a recorder of uploads and a hold in front of `fetch` (`window.__ups`, `__slowUp`, `__hold` / `sessionStorage` `cg-hold`) and uses `window.__fail`).
  `cdp_chatactions.mjs` (the chat page's F3b: the old `e2e/cdp_chat_b.mjs` moved over, 45 assertions, the ones of the enlarged view of a picture are not in it (it has not moved), then every state of the messages' actions: every button while a request is on its way (a regenerate held back with `window.__hold`) and while an answer runs (the mock's `slow=`), the ends of the versions' arrows, a switch the panel refuses, 复制 that works, falls back and fails (a recorder in front of the clipboard, `window.__clip` / `__clipMode`), a regenerate that succeeds, is refused, is cut, is stopped or fails with the model's error, the edit form (focus, height, Escape, Ctrl+Enter, empty, unchanged, the question and its 取消, the buttons while it works, a refused request keeps the form, what stays when the page is left and what goes with the conversation), 删除 (the question, 取消, a refusal, a 404, a message with no answer), 导出 from the header, ⋯ and the row (a recorder of the click on a link with `download`, `window.__dl`: nothing is written), hover, focus and touch, the phone with a form open. The mock cannot hold a request: the check does it in the page).
  A themed dropdown is opened with a click and its entry taken in a second step (React draws the list after the click, not within it): see `choose()` there.

## The chat page

`pages/create/chat/` is the page of a plugin whose `page:` says `layout: chat` (the old `PageLayouts.chat` of `static/chat.js`), shown by
`PluginFormPage` (the plugin is enabled, has no problems, and `isChatPlugin(plugin)`: the old `pageSpecOk` and `isChatSpec`). It is moved in
batches; the first two are done: the card with the machine bar, the note about the machine, the conversation list (search, 新对话, the rows under their
day, 加载更多, rename, the row menu, the phone's drawer), the header (title and ✎, model, the context the last round used, the action row, ⋯ on a
phone), the thread (user messages with their pictures, answers with the thinking block, Markdown, notes, facts; the empty state), the box (the draft
per conversation, the thinking control the model's abilities decide, the hint line, 发送 that says when it can be pressed) and opening, creating,
deleting and renaming conversations, and the `chat` events (another tab's changes); then sending a message and reading its answer: the stream (a new conversation made by the
first message, the answer drawn while it grows, the thinking line's seconds), 停止, following an answer that runs on the panel (after a reload, in another tab) and the thread that
follows the newest text with 「↓ 最新」; then (F3c) the pictures of the box (chooser, paste, drop, the upload, the thumbnails), the system prompt with its presets and the parameters, in the panel over the thread; then (F3b) the messages' actions: the versions of an answer, 复制, 重新生成 (and 重试), 编辑 / 删除 of a user message, 导出. Not moved: picking pictures from the 素材库, 「拿去对话」 and the enlarged view of a picture (their buttons say 「这一部分还没有迁移」).

**Where the state is.** One controller per chat plugin (`controller.ts`: `ensureChatController(plugin)`, `getChatController(id)`, also
`window.__cg.chat.controller(id)`), made when the page is first drawn and kept outside the components; its zustand store (`ChatState`: the
machine, the conversation and its id, the list, the caps, a rename under way, the text of the box, the phone drawer, counters for the
drawings) is read with `useStore(ctl.store, selector)`. `ctl.page` is the page object of the old page (`ChatRunnerPage` for the runner,
`MachineBarPage` for the bar, and `conversation()` / `caps()` for the checks). The controller listens to the panel's store (plugins, machines,
accounts: `pluginChanged`, `machinesChanged`, a plugin that is no longer a chat page is disposed) and to the `chat` event of the bus; it
does not poll. `PluginFormPage` / `ChatPage` tell it when the page is on screen (`setShown`) and when the 创作 tab is (`pick`, `activate`,
and `activate` every 30 s: the old `TICK_MS`, which tries the model information again after 10 s and starts a page that was not shown).

**What is kept when the page is left.** `CreatePage` keeps a chat page mounted once it was shown and hides it (`hidden`) when another sub-page or
tab is on: the old page hid its elements the same way, and it keeps what a DOM holds without a line of code: the text in the box, the scroll
of the thread, a title being typed (its box is not cancelled by the page being hidden: `RenameInput` ignores a blur while it is not on screen),
the `<details>` that are open. The thread's scroll is put back when the page shows again, in case the browser loses it. The state is in the
controller, so a page that is unmounted and mounted again (the plugin disabled and enabled) loses only what the controller lost with it.

**The browser's storage** has the old keys, shared with the old front end: `cg-chat:open` (sessionStorage), `cg-chat:last`, `cg-chat:draft:<id>`
(`new` for a conversation that does not exist yet), `cg-chat:drafts` (the keys of the drafts, at most 50), `cg-page:<plugin>:machine`
(`storage.ts`, which has a test).

**Message views.** Each answer is an `AssistantMessage` that reads its message from the conversation at each drawing and draws it again when
the controller calls `ctl.paintMessage(id)` (it registers itself in `ctl.views`: the old `ui.views` and `paintAssistant(view, msg)`), without the
others being touched. The Markdown goes into the boxes (`[data-part=body]`, `[data-part=think-body]`) with `Md.render` or, while an answer
streams, `Md.stream(box)` (kept in a ref, `update()` for a new text, `done()` at the end); the boxes have no React children, so React leaves
them alone. The whole thread is drawn anew when `epoch` changes (the old `renderThread`: `openConversation`, `newConversation`, a changed
`reloadOpen`), and the thread is scrolled after that as the controller says (`requestScroll('end' | { top })`, `takeScroll()`).

**Sending and the stream (`controller.ts`, the data work in `lib/chatsend.ts`).** `submit()` is what Enter in the box and the 发送 / 停止 button call: it is `stopCurrent()`
while the conversation shown has an answer, else `doSend()`. `doSend` takes the text, sets `sending` (the button is off, the box stays as it is), makes the options with
`runner.options(...)` (build.js in the build box: `setupBuildBox()` first; a failure is a toast and nothing is sent), and sends `sendBody(...)` (conversation, text, the
pictures of the 素材库 as `{lib}`, plugin, machine, options, thinking, and for a conversation that does not exist yet its `system` and `params`: `sendExtras()`). The
answer is read through `makeHandlers(ctx)`: `start` (`applyStart` puts the user message and the answer in the conversation, or replaces them for a regenerate or an edit;
a new conversation is made from the event; the box, the draft and the sent pictures are let go: `ctx.onStart`), `sync` / `delta` (appended to the version being written,
then `schedulePaint`), `done` / `error` (`endStream`, `failStream`; `gone` reads the conversation again). The answer belongs to the conversation it was sent to: when the
reader has gone to another conversation or to 新对话 before the `start` (`ctx.left()`), a conversation that the message made is not shown (`ctx.shownNew`), and an answer in
another conversation goes on in the background (`streams`, one per conversation: `ChatStream`) and is there, as far as it came, when the reader returns; `openConversation`
and `reloadOpen` end with `attachRunning(...)`, which follows an answer that runs on the panel (`runner.follow`). `syncStreams()` after each change sets `streaming` (the
button, the list's dots, 「↓ 最新」). `ctl.values()` are the parameters' values (the saved ones, through `loadForm`; the open form writes every change into them at once); `sendExtras()` and
`optionsCtx()` read `newSystem`, `newParams`, `caps`, `thinking`; `canSendNow()` reads `attach` (a picture that uploads, a model that cannot see) as the old page did.
- The redraw of a growing answer: the version in `streams[...]` is changed in place, then `schedulePaint(s)` asks for `ctl.paintMessage(msg.id)` once per animation frame
  (a hidden browser tab: after 100 ms), however many pieces came; only that answer's `AssistantMessage` draws itself again. `tickThinking` (every 500 ms) draws the answers
  that are thinking again: `AssistantMessage` draws 「正在思考…（N 秒）」 from `Date.now()` at each drawing (`thinkTitle` in `lib/chatview.ts`).
- The timers of a controller: the 500 ms one of the thinking line (`setInterval`, cleared by `dispose()`), the frame request and its 100 ms fallback of `schedulePaint`
  (cleared by `dispose()`), and the old ones: the draft (400 ms), the list reload (150 ms), the search (300 ms), the reload of the open conversation (200 ms). The page keeps
  its 30 s `activate`. `dispose()` runs when the plugin stops being a chat page and when the login form is shown (the streams stop with it).
- An answer that is stored as `streaming` with a generation is followed; one without a generation is drawn as the old page first drew it (the caret, the thinking line).

**Message actions (F3b).** `ctl.regenerate(msg)`, `ctl.switchVariant(mid, n)`, `ctl.removeUserMsg(mid)`, `ctl.downloadExport(cid)` and the edit form's `startEdit(msg)`, `setEditText`, `removeEditImage(i)`, `cancelEdit()`, `saveEdit()` are in
`controller.ts` next to `doSend`; the data work (how many messages come after one, the questions, the switcher's label and ends, what a switch / a delete does to the conversation, the bodies of regenerate and edit) is in
`lib/chatactions.ts`. `busyNow()` is the old one: while `sending` or the conversation shown has an answer a button says 「正在回答：先停止，或者等它答完」 (an info toast) and does nothing; the buttons are not disabled (the old page did not
disable them; only the arrows of the versions are, at the ends). `streamAnswer(call, ctx)` runs a regenerate or an edit the way `doSend` runs a send, through `makeHandlers`: `applyStart` handles the `start` without a user message (a regenerate) and the one with the user message
that is there (an edit), and only the answer that grew is drawn again. 重新生成 asks when messages come after the answer (they go); the 重试 of an error note is the same call. A switch of versions is `PATCH` of the message and
`paintMessage(id)`: `AssistantMessage` starts its two Markdown boxes over when the version shown (`active`) changes, as the old page's new view did. 删除 of a user message asks, removes it and its answer, and draws the thread anew at the same scroll.
导出 clicks a hidden `<a download="">` with the address of the export (the panel names the file); the list row's menu and the header's (also the phone's ⋯) call it. **The edit form** is `editing` of the controller's state
(`EditView`: the message, the text typed, the pictures that stay, `busy` while the question or the request is on its way), not the component's: it is still open with its text when the page is left and come back to, and it is dropped
whenever the thread is drawn anew (`epoch` changes: another conversation, 新对话, a new answer, a changed reading), as the old form was a node of the thread. 编辑 on another message replaces it; Escape cancels; Ctrl+Enter (Cmd+Enter)
saves; an empty text without pictures says 「先写点什么」; the question 「编辑后会删掉这条后面的 N 条消息，重新回答。继续吗？」 counts the messages after the one edited, not its own answer; both buttons are off while it works and come back on when the question was
answered no, the options failed or the request was refused before its `start` (the form keeps what was typed). The buttons under a user message show on hover or focus (always on a touch screen).
Not moved: `openImages` (a thumbnail's click) calls `ctl.notMoved()`.

**Pictures, system prompt, parameters (F3c)** is `chat/extras.ts`: `createChatExtras(host)` gets the controller's `get` / `set` / `subscribe`, the runner and the page, and is
`ctl.extras` (its own small store, `ctl.extras.store`: the panel that is open, the presets, `rev` for a change of `conv.system` / `conv.params`, `boxSeq`, `dropping`). It writes the three fields
of `ChatState` that sending reads: `attach` (`ChatPic`: id, name, lib, mtime, a local url, uploading; the `File` of one that uploads is kept in the actions' own map), `newSystem` and
`newParams`; for a conversation that exists it writes `conv.system` / `conv.params` and saves them (`PATCH`, 800 ms after the last edit; at once when the panel closes, the conversation
changes, `beforeunload` comes, the controller is disposed; a 404 and a lapsed login say nothing; when the login form comes up the waiting save is dropped, and `flushSettings` sends
nothing while `auth` is not `app`). A conversation read again (`reloadOpen`: another tab, or the echo of a save) gets a save that still waits, or one sent less than 2.5 s ago, put back into it. `ctl.extras.addFiles(files, { pasted })` is the one way in for the
chooser (`PicTools`), a paste on the box and a drop on the box or the thread (`picDropProps`, `onPastePics`): the checks and their words are `planFiles` of `lib/chatextras.ts`; an upload is
`POST /api/library/upload?name=` of the file itself, a failure takes the thumbnail away and says why; the local addresses are freed with the picture and at `dispose`. `Drawer` (`data-part="drawer"`)
holds `SystemPanel` (the box, 存为预设, the presets with their ⋯ menu: 改名, 用现在的内容覆盖, 删除) or `ParamsPanel` (`PageForm` of `pages/create/form/`, whose values are always
`loadForm(spec, 'chat', saved, page)` of the conversation's `params` / `newParams`: a change is stored at once, so `ctl.values()` needs no open form). The panel's content is made again when the
conversation changes (`key`), not when the same one is read again (the system box that has the focus is left alone). `Chips` draws the presets in the empty state. The header's two buttons call
`ctl.extras.togglePanel`. 从素材库选 still says it has not moved over.

**The bar** (`MachineBar.tsx`) is the part of the old `machineBar` for a plugin without an interface of its own; `MachineBarPage` is what it asks
of a page object. A plugin with an interface of its own (ComfyUI: a row per machine, `web_ui_hint`) is not moved.

**Look.** The page is compared with the old one (`bash web/compare.sh`, with `MOCK_CHAT=1`) in the states in its report. Things the old
style sheet did by accident and the reset of Tailwind took away are put back, with a comment, where the pixels need them: the markers of the
lists and the task checkboxes of Markdown, the size of a code block's 复制 button, the browser's own monospace face in a code block
(`styles/app.css`, "The chat page"), the grape ground of the delete entry of a menu (the old `button.danger`), the letter spacing of the labels
of the thinking control.

## Where each page is

| Page | Old code | State |
| --- | --- | --- |
| Shell: login, top bar, zigzag, tabs, background, theme, events, version reload | `static/index.html`, `app.js` | done |
| 状态 | `app.js` | done (`pages/dashboard`: 账号, 持有的机器, 机器监控 and its 历史趋势 dialog) |
| 创作 › sub-navigation | `app.js` | done (placeholders behind it) |
| 创作 › 插件 | `plugins.js` | first part done (`pages/create/plugins`: machines, installed plugins, tokens, deploy / redeploy / log dialogs, the notice after a grab, the dots), second part done (the settings dialog: every type of setting but `models`; 额外模型 says it is not moved over yet), third part done (the editor of a plugin's files, `EditorDialog`); to be moved: the 额外模型 setting and the editor's 试运行 (its button says it is not moved over; it needs the plugin form page) |
| 创作 › a chat plugin's page | `chat.js` (and what it uses: `markdown.js`, the chat runner of `runners.js`, `buildbox*`, the pure parts of `pagegen.js` / `components.js`'s `machineBar`) | done but for the 素材库 parts: batches 1 and 2 (`pages/create/chat`, `MachineBar.tsx`, `lib/chatsend.ts`): page, machine bar, list, header, messages, box, open / new / delete / rename, live updates; sending, the stream, 停止, following a running answer, the scroll with 「↓ 最新」; batch 3 done (F3c: `extras.ts`, `pages/create/form/`, `lib/chatextras.ts`): pictures of the box, system prompt, presets, parameters; batch 4 done (F3b: `MsgActions.tsx`, `lib/chatactions.ts`): versions, 复制, 重新生成 / 重试, 编辑, 删除, 导出; the page is moved but for picking pictures from the 素材库, 「拿去对话」 and the enlarged view of a picture (not in this migration with the 素材库) |
| 创作 › the other plugins' generated pages | `pagegen.js`, `components.js`, `runners.js` | not in this migration (a placeholder) |
| 创作 › 素材库, the enlarged view | `library.js` | not in this migration |
| 终端 | `app.js` | done (`pages/terminal`) |
| 抢机 | `app.js` | done (`pages/config`) |
| 账号 | `app.js` | done (`pages/credentials`) |
| MCP | `app.js` | done (`pages/mcp`) |
| API | `app.js` | done (`pages/api`) |
| 设置 | `app.js` | not migrated |
