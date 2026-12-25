# herdr-bots

A layout and mod for the Herdr app that show terminal agents as a list of bots, with one conversation for each.

- List with last message and status on the avatar. The bot that wrote last comes first, whether it answered in its chat or in a room, replied in a task or sent `bots message` to another bot, and the line says where, such as **room launch:**. What a bot receives doesn't move it. A message sent with `hc send` doesn't count. A bot that works moves only where it is working: in its row and its chat when you write to it or it works on a card, and only in the room, or in the row of the room, while it answers there. In place of the last message, a bot that waits for you says **Needs you** with the reason, and a bot that is off says **Offline**
- Search in names and in all messages, old conversations included
- Conversation with the bot's replies and actions
- Messages sent as you write them. One that ends with `@name` or `@file` gets a space at the end, because Claude Code can take Enter as choosing a suggestion
- Permissions and questions answered in the conversation
- Messages between bots, shown as cards in both conversations
- Memory: what each bot saved in its `MEMORY.md`, next to the shared `.md` files
- Team notes: what one bot learns in a task or room, every bot can use
- Profile: press the name of a bot to write its role and how other bots see it, and to choose its color, body and accessory
- Rooms: 2 to 10 bots in one conversation, with a menu of names when you type `@`
- Agent, model and thinking level of each bot, changed from the top of the conversation
- Team: who reports to whom, with the live status of each bot
- Board: epics and tasks for the bots, moved by what the bots are really doing
- A terminal command that lets the bots read and organize the board, with permissions that only you give
- Inbox: everything that waits for you, answered in one place
- Alerts: a macOS notification when a bot needs you or finishes a task
- Errors: the notification inside Herdr shows the start of the reason, and a click opens all of it
- The Mac stays awake while there is work
- Phone: a page on your home Wi-Fi to see the bots and talk to them from the phone
- Templates: make a new bot from one that already works
- Usage: what each bot used today, in the last 7 days and in total, by agent and model
- Unread marks, and pins to keep a conversation at the top. The pin is on the row of the list. A message counts as read only when its conversation is on the screen
- Copy a message, reply to it, or ask the bot to remember it. A block of text or code in an answer has its own **Copy**, which copies only the block, except inside a list or a quote
- Terminal hidden until you click the monitor icon

## Install

Requires macOS and the Herdr app, opened at least once.

```sh
git clone https://github.com/joaosantoz/herdr-bots.git
cd herdr-bots
./install.sh
herdr-app do layout.switch --name bots
```

The script copies only the `bots` layout and mod, and adds Devin and Droid to `programs.json` if they are missing. Then the previous version of that file is kept as `programs.json.before`. Herdr already knows Claude Code and Antigravity (`agy`). If the file isn't valid JSON, the script says so and installs nothing. Other layouts and mods are not changed. To see if something is missing on your Mac, press **Check** under **Check this Mac** in the [settings](#settings).

It also links the [command of the bots](#the-bots-command) as `~/.local/bin/bots`. If that folder has another `bots`, can't be written or isn't in your `PATH`, the script says so and goes on. With `HERDR_APP_HOME` set to another folder, the link is not made or changed, so a test copy never replaces the command you use. To remove the command, delete the link: `rm ~/.local/bin/bots`.

## New bot

Click **+** and give it a name.

- **What does it do?** is optional. The app writes it as the job in the bot's `AGENTS.md`, and as **How other bots see it** in its profile.
- Every new bot is told its own name, so it doesn't introduce itself as the agent that runs it. Bots that already exist don't change: add that line to their `AGENTS.md` if you want it.
- Some agents ask something before they start, such as whether you trust the folder. If a bot doesn't finish starting in 10 seconds, it shows **Needs you**, and you answer in the conversation or in the terminal.
- Sometimes Claude Code starts but doesn't tell Herdr its state. If its text box is empty and nothing runs, the app restarts the bot once, and the conversation continues. If it happens again, the conversation says so. When the app opened the terminal, messages from other bots carry the name of who wrote them, even before Claude Code tells its state.
- A bot that you create in the app takes nothing from a deleted one that had its name: no role, description, look, manager, category, model, unsent text, pin or read mark. The app first keeps all that in the table `former_bots` of `bots.db`, with the name and the time, and if it can't, the bot isn't created. There is no screen to bring it back.
- A new bot doesn't continue or show the conversation of a deleted one that had its name, and search doesn't find it there. The files of the agent stay on the computer. To know when it was born, the app writes a small hidden file in its folder, `.herdr-bot.json`. In a Git repository, the file shows as untracked.
  - The file goes with the folder, so a folder that you move or bring back from a backup shows its whole conversation. So does a bot without the file, or with one that can't be read, such as the bots you already have.
  - If you delete a bot, talk to a new one with its name and then put the old folder back, the two conversations mix: the agents save both under the same path.
- If a terminal with the name is still open, the app asks you to close it before it creates the bot. Without that, the new bot would take the agent of the old one.
- A folder that comes back in another way, made by you or by Bot Resources, may be [the same bot or a new one](#a-folder-that-comes-back). The app asks.
- If the folder of the bots can't be read for a moment, the list keeps the bots, says **Couldn't open** with the path, and tries again by itself. Nothing is taken as deleted. When reading or watching for changes fails, the top of the list says why, and the tries slow down to one every 30 seconds.
- To change the job later, edit `AGENTS.md`. A bot that is running receives [what changed](#changes-to-agentsmd). The profile is separate, and the bot itself doesn't receive it.

### A folder that comes back

When a folder with the name of a bot you had appears and it isn't the folder that the app knew, the app asks whether it is the same bot. The question is at the foot of the list, in the conversation and in the Inbox.

- **Same bot** keeps everything, and what was waiting for it is sent once.
- **New bot** starts clean, as one that you create in the app: no old conversation, profile, model, unsent text or [permissions](#permissions). It asks you to press again. The app first keeps what the old one left in `former_bots`. What was waiting isn't sent, and what the old one was doing ends: cards and room messages show as failed, phone messages as not sent, and direct messages go to `former_bots`. The bot stays in its rooms.
- Until you answer, the app doesn't start the bot and sends nothing to it. The bot stays in the list. If its terminal is open, the app leaves it open, and **New bot** asks you to close it first.
- When several ask at the same time, **Same bot for all** answers for all of them. There is no **New bot** for all.
- The app knows a folder by its number on the disk, and by the `.herdr-bot.json` inside it. A folder that you rename or move away and bring back on the same disk doesn't ask. A copy, such as a backup, asks only if it doesn't have that file.
- After you update to this version, the bots you have don't ask. The names that `bots.db` knows without a folder ask if they come back, also if you had only moved the folder at that moment.
- The number of the disk may change when the Mac restarts. That asks nothing for the folders on the same disk as `~/botz`.
- If you copy the whole `~/botz`, for example to another disk or another Mac, every bot without `.herdr-bot.json` asks. Use **Same bot for all**.

### Changes to AGENTS.md

A bot reads its `AGENTS.md` when it starts. If the file changes while the bot is running, the next message that it receives also carries the new and the removed lines, once. A bot that runs on Claude Code gets them with any message: from its chat, its terminal, another bot, a task or a room. Devin, Droid and Antigravity get them only with a task or a room message.

- Nothing is sent only for this. Several changes go together, and a change that you undo is not sent.
- If the message fails, or you stop the bot before it starts to answer, the changes go with the next one.
- When the changed lines have more than 2,000 characters, or are far apart in a file of about 400 lines or more, the message only asks the bot to read the file again. It does the same when the app doesn't know which version the bot read, for example because the bot started and the file changed while Herdr was closed.
- A bot that starts again reads the file again, so it receives nothing about earlier changes. This includes a new agent or model, and a terminal that recovered.
- For Claude Code, the app adds a [hook](https://code.claude.com/docs/en/hooks) to `.claude/settings.local.json` in the folder of the bot, and keeps everything else in that file. Your global settings don't change. The app looks at the file when it opens and when a bot starts, and writes only if the hook is missing or different.
- The hook runs before each message and takes about 0.05 seconds. It also runs when you stop the bot, to give the changes back if the bot had not started to answer. This needs Claude Code 2.1.335 or later. If it fails, or takes more than 1 second, the message goes without the changes. Your message looks the same in the chat.
- Only the session in the terminal of the bot gets the changes. If you run `claude` by hand in the same folder, it gets nothing, and the changes still wait for the bot.
- A change can arrive twice if the database gets stuck while the app notes that it was delivered, if a task or room message is sent at the same moment as another message, or because Claude Code itself tells the bot about the first change after a start.
- A change can get lost if another hook of yours blocks the message, or if you stop a task or room message before the answer and another message brought a newer change in the meantime.
- If two changes went in two messages in a row and you stop the bot before it answers, only the second change comes back. If the database is stuck when you press Esc, the change doesn't come back.
- To remove the hook from every bot, turn off **Changes to AGENTS.md in any message** in the [settings](#settings). Do it before you remove the app. The file is written again in the format of the app: the spaces and line breaks can change, and a number above 2^53 is rounded. It is deleted if nothing else is in it, also when it was yours and empty (`{}`). While it is off, Claude Code bots get the changes only with a task or a room message.
- If `.claude/settings.local.json` is a link to another file, the app doesn't change it and tells you. That bot gets the changes only with a task or a room message.
- It works for the bot's own `AGENTS.md`, up to 100 KB. Changes to `CLAUDE.md`, `MEMORY.md` and shared files are not sent.

## Text left in a terminal

If the terminal of a bot has text that you typed and did not send, a message would be pasted into it, and both would go out together. So the app sends nothing to that bot until you send or erase the text: room messages, tasks, news of cards and your direct messages, also from the phone. Then the queue goes on by itself, in order.

- The room, the card and the direct message say why they wait, with **Open terminal**. The phone page says why too. The conversation of the bot says it too when something else waits, such as a change of model or the messages for a new agent.
- The app reads the terminal just before it sends, and every 5 seconds while there is text. What you start to type in the last moment can still go out together with the message. A text taller than the terminal counts too.
- **A menu can hide the box where you type,** such as the ones of `/model`, `/cost` and `/status`. A message sent there is lost, and Enter can confirm the menu. So the app also waits when it can't see the box, and says so. Open the terminal and close the menu with Esc: the queue goes on in a few seconds.
- **A Claude Code bot that is idle with a screen like that open shows Needs you,** about 10 seconds after the app sends a command such as `/config`. For a command that you type in the terminal, it takes up to 5 seconds for each idle bot, and 5 more. The app doesn't need to know the screen: it looks twice for the box, 5 seconds apart. The bot leaves **Needs you** by itself when the screen closes. You answer only in the terminal, and there is no **Continue anyway**. In a terminal with less than 10 lines, the app can't tell, so the bot stays as it is. The same happens in a terminal where the app hasn't seen the box yet, such as one that opens with a screen, or if a new version of Claude Code draws the box in another way.
- A `!` alone in the box counts as text too: a message sent there would run as a command of the shell.
- Only the box with its sign, `❯` or `!`, counts as the place where you type. So a permission request on the screen holds the message too, also when the bot hasn't said yet that it waits for you.
- **Continue anyway** sends without seeing the box for 30 seconds. It ends before that if the app can read that terminal again, or if the app closes. What still waits after that says why again. When the bot has to restart, the button is **Restart and lose any text**, and your messages wait for the new terminal. Neither is there if the app had already seen text in that terminal.
- If the app can't check the folder of the bot or read its own database, what waits says so. The app tries again by itself.
- After 1 minute without seeing the box, the Mac tells you, once in each wait, if the alerts are on.
- **Stop** never erases that text. If the terminal can't be read at that moment, the message that you stopped can stay in it, and the next ones wait for it.
- If a card ended without saying its result and you send the text, instead of erasing it, the card goes to **Needs you**: the bot moved on to your message.
- Only in Claude Code: in Devin, Droid and Antigravity the app can't see that text. There, if you press **Stop**, the app erases nothing, because the message that you stopped may be back in it. The next messages of that bot wait after every **Stop**, also after you close Herdr, until you press **The box is clean** or its terminal closes. The button appears when the bot has stopped.
- If a bot goes on working for 5 seconds after **Stop**, its chat says so, and so does the room or the card where you stopped it. **Stop again** and **Open terminal** are there. The notice goes away when the bot stops, and the app doesn't press anything else by itself.

**Pasted text stays out of a hidden terminal.** Herdr gives a paste to the last terminal used when no text field has the keyboard, for example from a dictation app. In this layout that terminal can be hidden, so the app keeps a tab called **No terminal** as the active one. A text pasted at that moment goes nowhere: click the message field and paste again. The tab also appears in the main layout of Herdr. If you close it, the app makes it again.

## Rooms

Click **+**, then **New room**.

- `@name` calls one bot, and `@everyone` calls them all. After `@`, the list finds a bot by its name and by its folder.
- While you write, the line above the field says who will receive the message. If you write the name of a member without `@`, **Mention** next to it adds the `@` for you, and only that bot and the ones you named with `@` receive it.
- Without a mention, only one bot answers: the last one that spoke, or the first member.
- When a message calls more than one bot, they answer one at a time, in the order of the `@` in your message, or of the room with `@everyone`. Each one receives the answers that came before, and passes when it has nothing to add. A line in the room says who answers now and who comes next.
- A bot that is offline, busy, waiting for you or with unsent text in its terminal is passed over, and the line says why. It answers when it can. After 2 minutes without an answer, the next bot goes too.
- If you write again before a bot answers, it gives one answer to both messages.
- A bot can call another with `@name`. After each message of yours, bots call each other at most three times in a row. The names in the fourth answer are ignored, and the room and the phone page show a line under it for each bot, such as "iris wasn't called: the bots called each other too many times in a row." To call that bot, write its `@name` in the room. Your message starts the count again.
- To name a bot without calling it, write `@@name`. `@name` inside code, a link or a line that starts with `>` calls nobody. A code block that doesn't close, or a lone backtick, counts as common text, so an `@name` after it calls. In the answer of a bot, only a name with a label calls, and that code block is the one exception.
- The button at the top of a room renames it, changes its bots or deletes it. Deleting a room keeps the bots.
- **Stop** interrupts only the bots that are answering in that room.
- With 4 or more answers that need attention, the room shows one line with how many failed, were stopped or wait for you, and the bots. **Show** opens the list, with the same buttons, and **Hide** closes it.
- If you stop a bot in its own conversation or terminal while it answers a room, the unfinished answer is not posted and calls no other bot. The room says that the bot was stopped, with **Try again**. It sends again only what the bot did not answer. With Devin, the app doesn't see the stop, so a text cut while it is being written may still be posted.
- The message that calls a bot arrives whole, and so does your last message in the room, unless the bot already answered or passed after receiving it. The others are the newest that the bot has not seen, each one up to 6,000 characters. Up to 30 messages go in all, plus those that must arrive whole when they are older. If something was left out, the bot is told how much. When many calls wait for one bot, up to 200 kB of them go at a time, and the rest goes after its answer. One longer call goes alone.
- The first message after the app opens [a new conversation](#tasks) also carries up to 10 of the latest messages that the bot already saw or wrote, marked as a record. Your last message in the room goes too, whole, even if it is older than those.
- Rooms share the conversation. Memory stays with each bot.
- Each message to a bot includes the role of the other members and how other bots see them, so it can call the right one. Write both in the [profile](#profile) of each bot, or how other bots see it in its `AGENTS.md`.

## Profile

Press the name of a bot at the top of its conversation.

- **Name** is shown everywhere in place of the name of the folder, and `@name` calls the bot by it. It is one word of up to 32 letters without accents, numbers and hyphens. Clear the field to go back to the folder.
  - The folder doesn't change, and neither does the name of its terminal: `hc` still uses the folder. In a room, the bots read both, such as `poppy (folder bot-resources)`. A message that a named bot sends to another carries `name="poppy"` in its `<hc>` tag.
  - The folder and the old names still call the bot. A name that a bot used can't be given to another one, not even after the bot is deleted.
  - If you make a folder with the name of another bot, the folder wins, and that bot shows its own folder until yours goes away.
  - When the app asks if [a folder that came back](#a-folder-that-comes-back) is the same bot, the bot shows its folder until you answer. **Same bot** gives the name back. **New bot** doesn't, and nobody else can use it.
  - In the messages, cards, notes and memory, `@name` of a bot is a label with its name of today, also in old messages, and a click opens the bot, also with a tap on the [phone](#phone). The saved text doesn't change. **Copy** gives the name of today as plain text. Code, links, e-mail addresses and the names of deleted bots stay as they were written. Outside a room, a mention calls nobody.
- **Role** is a short label, shown next to the name.
- **How other bots see it** says what the bot does and when to call it. The other bots read it in rooms, and its manager reads it before splitting a task. They receive the first 400 characters, as information and not as orders.
- While **How other bots see it** is empty, the app uses the section with that title in the bot's `AGENTS.md`, such as `## How other bots see it`, up to the next heading. Bot Resources writes it in every new bot. The text in the profile always wins.
- The text in the profile is not sent to the bot itself. Its own instructions live in the `AGENTS.md` of its folder.
- Without a role and without either text, the other bots see only the name.

### Categories

Write a category in the profile of a bot, or choose one that another bot has, then **Save**. The list then groups the bots, and each bot shows its category in a tag next to its name. The tag is also next to the name at the top of the chat, in the messages of rooms and on the cards of the board. Where the two don't fit, only the name appears. **None** takes it away.

- At the top come the bots that wait for a permission or an answer, then the pinned ones. They don't repeat in their group. After them come **Rooms**, the categories in alphabetical order, and the bots with **No category**.
- Click the title of a group to close or open it. A closed group shows a dot when a bot in it has an unread message, and its title is marked when the open conversation is in it. Herdr remembers what you closed.
- While the pointer is over the list, the order waits, so a click doesn't land on another bot. If a bot in a closed group needs you meanwhile, the title shows a red dot.
- A category has up to 24 characters. It doesn't change the folder or the `@name` of the bot, and other bots don't receive it with their messages. You change it, and so does a bot with [the permission](#permissions) to change roles and categories.
- If you rename the folder of a bot, it loses its category. While no bot has a category, the list has no groups.

### Permissions

**Manage the board** makes the bot an owner of the board: with the [bots command](#the-bots-command), it can create cards for any bot, and change, assign and move any card. More than one bot can have it. Without it, a bot creates cards only for itself and changes only its own.

**Change models** lets the bot change the model and the thinking level of any bot that runs on Claude Code, Devin or Antigravity, including its own, [with a reason](#changing-the-model-of-a-bot). Without it, a bot can't change any.

**Change roles and categories** lets the bot write the role and the category of any bot, including its own. Without it, a bot can't change any. It never changes the name, how other bots see it or the look.

```sh
bots profile list
bots profile change iris --role "Designer" --category "Product"
bots profile change iris --category ""
```

- `list` prints the role and the category of every bot. An empty text in `change` takes the role or the category away.
- A role written with the command has up to 80 characters, the most that the other bots receive.
- The answer says what was there before, so the change can be undone. The app keeps no history of it.
- If you are writing in the same field of the profile, your text stays, and the profile tells you that the saved one changed.
- To let a bot use the command without asking you, in Claude Code, add `Bash(bots profile *)` as shown in [The bots command](#the-bots-command).

**Manage team notes** lets the bot edit and remove any [team note](#team-notes) and bring back the ones that a bot removed. Without it, a bot can only read the notes.

**Record your approval** lets the bot write on a card that you [approved it](#approval) in a chat. It has to quote your words.

**Start and stop bots** lets the bot [start and stop any other bot](#starting-and-stopping-a-bot). Without it, a bot can't start or stop any.

- A permission works as soon as you press **Allow** or **Remove**. Only you can do that: no command gives or takes a permission.
- A new bot starts without permissions, also when it is a copy of another. When you delete the folder of a bot, the app takes its permissions away, but only while it shows the `bots` layout. If another bot with the same name is made before that, for example in another layout, with Herdr closed or right after deleting, check the permissions of the new one.

### Other folders

The profile of a bot that runs on Antigravity has **Other folders**. The app opens it with `--add-dir` for each folder that you add here, and there it reads and changes files as in its own folder: without asking, also with commands. In any other folder its commands can't write from the sandbox, and Antigravity decides when to ask you, as [Status](#status) says.

- Add the smallest folder that the work needs, such as the copy of one repository. The bot can change everything in it.
- The app refuses your home folder, its hidden folders, `Library`, the folder of the bots and anything outside your home. It follows links before it checks.
- A change counts the next time that the bot starts. Each start checks the folders again. If one was moved, or is now a link to another place, the bot opens without it and a notification tells you.
- Only you add folders: no command does it. A new bot starts with none, also when it is a copy of another, and they go away together with the [permissions](#permissions).

### Tools

The profile shows the **MCP servers**, **Skills**, **Plugins** and **Connectors** that the files of the agent tell, each with where it comes from and whether it is on. The app reads the files when the profile opens and with **Read again**. It changes nothing in them, starts no server and saves nothing.

- **Keys stay in the files.** The app takes only names and on or off fields. Commands, arguments, addresses, headers and environment values are never shown or saved.
- **The state is one of these:** On, Off, Only you start it, Not approved, Not used, Not installed or Unknown. On appears only when the files tell it. **Not used** means that another one has the same name and is used instead.
- **Plugins** may bring servers and skills that aren't in the lists. The lists say so when a plugin is on.
- **Connectors** live in your account, not in the files, so the list is not available. For Claude Code, the app says when `disableClaudeAiConnectors` turns them all off for the bot, and shows the ones that are off for it. A `true` in any settings file counts, even with a `false` in another.
- **Devin** also imports from Claude Code, and those lines say so. It imports from other programs too, and the app doesn't read those.
- A file that is cut, closed to the app or larger than 20 MB is named, and what depends on it is Unknown. The rest still appears.
- **Devin and Droid plugins:** Devin's documentation doesn't say where they are kept, and Droid's files don't tell if one is installed, so an enabled one is Unknown.
- With a list of allowed servers in the settings of Claude Code, or a rule by command or address, the servers are Unknown.
- The app can't know the rules of an organization, the options given when an agent starts, a settings folder moved with `CLAUDE_CONFIG_DIR`, or whether a server answers. For a bot inside a larger Git repository or in a Git worktree, it doesn't say what is on.

## Keys

| Keys | What it does |
|---|---|
| `⌘⇧↑` `⌘⇧↓` | Opens the chat above or below in the list, rooms included. Closed groups are skipped |
| `⌘⇧F` | Goes to the search at the top of the list |
| `⌘⇧I` | Opens or closes the Inbox |
| `⌘⇧O` | Opens the board |
| `⌘⇧.` | Stops the open bot or room, when its **Stop** button is on the screen |

In the message field, `⌘⇧↑` and `⌘⇧↓` change the chat only while the field is empty. With text in it, they select to the start or the end, and your draft stays with its chat. In the other text fields, these two and `⌘⇧.` leave the chat alone.

The keys work while a part of this layout has the keyboard. With the focus in a terminal, none of them does anything. Right after the app starts, click anywhere in it first if nothing has the keyboard.

## Your messages to a bot

Every message shows its time, in conversations, rooms and on the phone. A line divides the days, such as "Yesterday" or "Dec 20". On the Mac, keep the pointer on the time to see the full date.

A chat opens with its latest messages. Scroll up to load the older ones, in chats and rooms, up to the first message.

- **Back to the latest** returns to the newest messages. When a new one arrives while you read, the button says **See the new messages**, and what you read stays in its place.
- The app keeps about 800 lines around what you read, so that a long conversation stays light. A longer run of steps in a row stays whole while it is near. The others are loaded again when you go back to them.
- If a part can't be loaded, the conversation says so, with **Try again**.

The work of a card is one line in the chat, such as **Worked on the task Fix the login**. The last answer of the bot is below it, on the Mac and on the phone.

On the Mac, an image named in a message of a chat or room appears under it. A click opens it in its app.

- It can be `![chart](chart.png)`, from the folder of the bot, or a path such as `/Users/you/chart.png`, also in inline code. The text of the message stays.
- Up to 6 PNG or JPEG images of each message appear, each one up to 15 MB and 16 megapixels. Other images, and one that doesn't exist, show only the path. A file that is created after the message appears when you open the chat again.
- An image from the internet shows a link, and nothing is loaded.
- Herdr only draws files of its own folder, so the app makes links to the images in `~/.config/herdr-app/bots-images`, without copying them. It removes the links after 30 days.

The path of a file or a folder of the Mac, such as `/Users/you/site/index.html` or `~/notes.md`, is a link in the messages, cards and notes. Press Command and click to open it. A click alone only says how.

- A page, a picture, a PDF, a text, a sound or a video opens in its app. A source file, such as `.js` or `.sh`, opens in the text editor and never runs. Anything else, such as an app, is only shown in the Finder.
- The path has to start with `~/` or a folder such as `/Users`, `/tmp` or `/Volumes`. A path relative to the folder of the bot, or inside a block of code, stays as text. So does one with spaces, unless it is in inline code and ends with the name of a file.

A message that you write while the bot can't receive it waits, and goes out when the bot is ready. It also waits for [text left in the terminal](#text-left-in-a-terminal).

- If a message may not have arrived, it is never sent again by itself, and the next ones to that bot wait for it and say so. The [phone](#phone) has its own line.
- **Try again** sends it again before the others. **Remove** takes it out of the line. Then the next ones go out, in order.
- The line stays when Herdr closes. When you open it again, the messages that had not left go out by themselves, once and in order.
- If Herdr closes while a message goes out, the app looks for the same text in the conversation of the bot. If it isn't there 90 seconds after Herdr opens, the app says that it may not have arrived and leaves the choice to you. This can happen with a command such as `/compact`, which may not appear in the conversation. A message that arrived may also be asked about, when the bot is still busy or its text was joined to another one.
- The line is in `shared.json`, in the folder of the Herdr app, as plain text, so don't send a password. Each message leaves the file when the conversation has it.
- If you delete a bot, its line is erased without a notice, and a new bot with the same name doesn't receive it. The same happens when you rename its folder. If the folder was replaced while Herdr was closed, the line waits for [your answer](#a-folder-that-comes-back). This doesn't cover a message from the [phone](#phone) when the bot is deleted and made again while Herdr is closed.

### Reply to a message

Keep the pointer on a message and press **Reply**. The field shows who you quote and the start of the text, and **Cancel** takes the quote away.

- The bot receives the quoted text with its author, marked as a quote and not as a new request, and then your text.
- In a room, a reply to a bot calls that bot. If your text has `@name`, it calls the ones you name. A name inside the quote calls nobody.
- Your message shows the quote. Press it to go to the original. If the original is gone, the app says so, and your message stays.
- A quote has up to 6,000 characters. When a longer text is cut, the bot is told. A reply to a reply quotes only its new text.
- The quote stays in the field when Herdr closes, like the [text you didn't send](#text-you-didnt-send).
- A command, such as `/compact`, and the answer to a question of the bot go without the quote, which stays in the field.
- The phone shows the quotes, but can't reply to a message yet.

### Text you didn't send

What you write to a bot or in a room stays there until you send it, also after Herdr closes and opens. The fields of a new bot, a new room, a profile, a memory note, a team note and a free answer in the Inbox do the same until you save or send. When a note or a profile changed since you typed, the app shows what it says now before you can save over it. When the question changed, the Inbox shows your answer under the new one, to use there or discard. The windows of a card and of a plan keep it too, when you close them without saving, and say that the text is back.

- **Discard changes**, in the window, throws the text away. It asks you to press again.
- Sending or saving erases the draft. Deleting the room or the card erases it too.
- The drafts stay on this computer, in `shared.json`, in the folder of the Herdr app. They are plain text, so don't leave a password there. If Herdr closes while you type, the last half second can be lost.
- A message that you sent and that still waits for a bot isn't a draft. It has [its own line](#your-messages-to-a-bot).
- If a plan was made again, the draft of the old one doesn't come back.
- Other windows, such as **New bot**, don't keep what you typed.

## Messages between bots

When one bot writes to another, both conversations show a card with who wrote, who received it and when.

- The card appears when the other bot receives the message. Until then, the sender shows only the step **Message to**.
- Messages exchanged during a task or a room answer are shown after it.
- The text is shown as it was written, without formatting. A long one shows the first three lines, and **Show more** opens the rest.
- A message from a terminal or a subagent that is not one of your bots stays as a single line, **Message from**.
- This works for bots that receive messages in Claude Code, Droid or Antigravity.

### Sending a message from a bot

A bot writes to another one with `bots message`, from its own terminal:

```sh
bots message iris "The tests of the login pass now"
bots message iris,nilo < report.txt
bots message list
bots message cancel 12
```

- The command saves the message, and the app delivers it while Herdr shows the `bots` layout. The app writes the name of the sender, so the bot that receives it always knows who wrote.
- **The text of a message never presses keys in the other terminal.** The app takes out the control characters, which could change the permission mode, and keeps lines, tabs, accents and emoji. The same goes for room messages, tasks, news of cards and what a new agent receives. What you write yourself to a bot goes as you typed it.
- **It never joins a message to your text.** If the terminal of the other bot has text you didn't send, a question open or [a text box the app can't see](#text-left-in-a-terminal), the message waits. The app reads the text box only in Claude Code.
- A bot that is working receives the message in the middle of its work. During a room answer, the message waits for the end of it. What you wrote in the chat goes first.
- **A message wakes a bot that stopped with a connection error or a failure of the server**, which Claude Code shows as `API Error`. It goes out one minute after the error, and only once. If the error comes back, the next message waits another minute. A room answer that was cut by the error counts as failed.
- After any other error, such as a usage limit or no credit, the message waits until you make the bot work again. When Claude Code asks you to sign in, the message waits too.
- The command waits up to 10 seconds and says if the message was delivered or why it waits. A message that waits goes out later by itself, also after a restart of the bot or of Herdr. While everything is paused, it waits for **Continue**.
- `list` prints the messages of that bot that didn't go out yet, and `cancel` takes back one that still waits.
- If nobody delivers, for example because Herdr shows another layout, the command says so and ends with exit code 3. The message stays saved.
- While a message is going out, no room message, card or change of model enters the same terminal. If you are typing there at that moment, Herdr can hold the message for as long as its `draft_wait` says.
- When the app doesn't know if a message arrived, it doesn't send it again. The sender receives a message about it.
- The names must be exact, with the same capitals. A wrong name in the list sends nothing to anyone. The name of the folder, the name you gave the bot and its old names all work.
- A message has at most 50,000 characters, without control characters.
- `bots.db` keeps every message, also the delivered ones, and nothing deletes them. Each one takes about the size of its text.
- `hc send` still works, without these checks. A bot needs it for a terminal that is not a bot, or for an emergency while everything is paused.
- To let a bot use the command without asking you, in Claude Code, add `Bash(bots message *)` as shown in [The bots command](#the-bots-command).

## Search

Type at least 2 letters in the field at the top of the list. Names come first, then messages grouped by bot, room and task.

- Case and accents don't matter. With more than one word, a message must have them all.
- Each group shows its newest results, up to 20.
- Press a result to open it. An older message opens with the messages around it, and **Back to the latest** returns to the conversation.
- A search for the name, an old name or the folder of a bot also finds the messages that mention it with `@` and any of the others.
- Only the bots' own conversations, the rooms and the tasks are searched.
- A search that gives no answer starts again by itself, and typing something else starts a new one.

## Agent, model and thinking

Click the agent name at the top of a conversation. The lists come from the agents installed on the computer.

- **Change** restarts a running bot and continues its conversation. It stops what the bot is doing.
- **Devin can go on working after its terminal closes,** since version 3000.13.4. So the app opens it with `--process-model in-process`, which ends it with the terminal. A Devin that is already open without this option isn't restarted by itself: the window or the profile says so, and **Change anyway** or **Restart anyway** does it. The Mac tells you when a change waits for this. If the app can't read the version of Devin, it doesn't restart it, and says so. A bot that is off still starts, without the option, and the Mac tells you. This comes from the documentation and wasn't seen in the real Devin. It isn't known if a command left in the background ends with it, nor if `--continue` opens a session that is still working.
- With another agent, the bot keeps its folder, memory and rooms. The new agent receives the last messages from the conversation saved on this computer, so this works even when the old agent has no tokens left.
- Droid keeps the model of an old conversation, so a new model opens a new one and receives the last messages.
- An offline bot uses the choice the next time it starts.
- Each bot keeps one choice for each agent. **Default** leaves the decision to the agent.
- The first message after a change may use more tokens, because the new model may have to read the whole conversation again. This was not measured.

### Changing the model of a bot

A bot with the permission **Change models** can ask for another model or thinking level, for itself or for another bot:

```sh
bots model list iris
bots model change iris opus high --reason "This task needs more thinking"
bots model change iris default --reason "The simple work is back"
```

- `list` prints the model that the bot uses, the change that waits for it, and the models of its agent with their levels. The app reads them from the agent when it opens and once an hour.
- Without a level, the command uses `default`. In Devin and Antigravity the level is part of the model, so it has to be said.
- The command only asks. The app makes the change, while Herdr shows the `bots` layout.
- **It never stops work.** The change waits while the bot works, waits for your answer, has a subagent running or has a task or a room message in progress. Then the bot restarts and continues the same conversation. A command left in the background holds the change until it ends or the bot stops it, for at most 30 minutes after the last answer of the bot.
- **It looks for text that you did not send.** If there is any in the terminal of the bot, the change waits until you send or erase it. It also waits, and the profile says why, when the app [can't see the box where you type](#text-left-in-a-terminal). The app looks just before the restart, so what you start to type in that last second is lost. Only in Claude Code: in Devin and Antigravity the app can't see that text, and the restart loses it. In them it can't see a subagent or a command left in the background either, and the restart ends them. When you change the model yourself, the bot restarts at once, and that text is lost too.
- **Your own change goes on if you close its window.** If it fails after that, a notice says why. What you write to the bot in the meantime waits for the new terminal.
- While the change waits, the bot receives no new task or room message. They go out after it. Your own messages still go to the bot. One that you send during the restart, from the app or from the phone, waits and arrives after it.
- A bot that is off is not turned on. It uses the new model when it starts.
- While everything is paused, the change waits too.
- Each bot has one change waiting, and a new one takes its place. **Your choice wins:** if you change the model or the agent, the change that waits is dropped. If you remove the permission of a bot, the changes that it asked for and still wait are dropped too.
- Not for Droid, because there a new model opens another conversation. Only you change the agent of a bot.
- `bots.db` keeps every change of model: who asked, when, from what to what and why. The ones you make are there too.
- **The profile shows it.** Under **Changes of model** are the change that waits, with **Cancel**, and the last changes: from what to what, who, when and why.
- **Undo** goes back to the model from before the last change, with one click. It is your choice, so a bot can't replace it, and it waits for the bot to be free like the other changes. It is not there for Droid, or while another change waits.
- After the restart, Claude Code can ask if you trust the folder. Then the bot needs you, the change counts as made, and its tasks wait for your answer. The app never answers that question.
- If Herdr closes in the middle, the change ends or waits again when you open it, and the bot restarts only once.
- If the app can't stop the bot or doesn't find its agent, it leaves the bot as it is, drops the change and tells you. If the bot doesn't start again, the app tries once more and then tells you.
- To let a bot use the command without asking you, in Claude Code, add `Bash(bots model *)` as shown in [The bots command](#the-bots-command).

### Starting and stopping a bot

A bot with the permission **Start and stop bots** can turn another one on or off. Any bot can see which ones are on:

```sh
bots list
bots start iris
bots stop iris --reason "It deletes files outside its folder"
```

- **`start`** does the same as **Start**: the bot opens with the agent, the model and the folders that you chose, and continues its conversation. If its terminal stops at a question, such as whether you trust the folder, the command says so, and only you answer it.
- **`stop`** closes the terminal at once, also in the middle of the work. Text that you did not send there is lost. The conversation goes on at the next start.
- **You see who did it.** A notice says which bot stopped which, and why. While the bot is off, its chat says it too, with **Start**. The profile keeps the last starts and stops under **Started and stopped by bots**.
- The card that the stopped bot worked on goes to **Needs you** with the reason. So does a card started by a bot that still waits for the stopped one, because it would open it again. A card that a bot starts after the stop opens it.
- A command that the bot left in the background, detached from its terminal, can go on. In some versions of Devin the work itself can too, and the answer of the command says so.
- The app does it, in about 2 seconds, while Herdr shows the `bots` layout. If the app doesn't take the order, the command cancels it and says that nothing changed.
- A bot can't start or stop itself. **Pause all** doesn't hold these commands.
- To let a bot use the command without asking you, in Claude Code, add `Bash(bots start *)` and `Bash(bots stop *)` as shown in [The bots command](#the-bots-command).

## Templates

Press the name of a bot to open its profile, then **Save as template** or **Duplicate**.

- A template keeps `AGENTS.md`, role, how other bots see it, look, agent, model and thinking. It does not keep memory, conversation, rooms, tasks or manager.
- `AGENTS.md` is shown before saving, so you can remove personal details. The original bot does not change.
- Templates appear in **New bot**. Choose one to use, rename or delete it.
- Each template is a folder in `~/botz/.templates` with `AGENTS.md` and `template.json`. Copy the folder to use it on another computer.

## Bot Resources

The list starts with **Bot Resources**, a bot that interviews you and hires other bots, each with one job, clear limits and a way to prove that the work is done. It does not give them a personality: a trait that changes the work becomes a rule. It is created the first time you open the layout, with the first agent installed on the computer, and stays offline until you press **Start**.

- It is a bot like the others: its folder is `~/botz/bot-resources`, and you can change its agent, profile and `AGENTS.md`.
- Ask it to review the team, and it reads the instructions and recent conversations of the bots and proposes changes. It changes nothing before you approve.
- It is created only once. If you delete its folder, it doesn't come back. To have it again, run `sqlite3 ~/botz/bots.db "delete from default_bots"` and open the layout again.
- A bot that already has this name is not changed.

## Board

Click the board icon at the foot of the list, then **+** to write a **Task** or an **Epic**. A task has one bot, and nothing is sent until you press **Start** or a bot starts it. An epic has a lead, the bot that plans it as tasks, and begins with **Plan**.

- **Backlog** is for what you don't want to do yet. A new card enters **To do**. **Move to Backlog** and **Move to To do** change its place, and a card in either column has **Start**. Epics stay in their own row, without a backlog.
- **Drag a card** between Backlog, To do and Done, and up and down in Backlog and To do. A line shows where it enters. Move it near the end of what a long column shows, and the column scrolls. In a narrow window, which shows one column at a time, hold the card over the name of another column to open it, and then choose the place.
- Your order stays in Backlog and To do, also after Herdr closes. The other columns go by date. Until you put a card in a place, these two go by date as well, the newest first. After that, a card that arrives enters at the end, and one that was there before comes back to its place.
- Dragging follows the rules of the buttons. A card that was started, or that waits for other tasks, has to be stopped first. A card dropped in Doing or **Needs you** stays where it was, and the board says why. So does one that changed while you dragged it. The order changes nothing in what was already started.
- A bot does one thing at a time: tasks and room messages wait for each other.
- The card moves to **Done** only when the bot says that the work is done. It moves to **Needs you** when the bot asks something, is offline or didn't finish. Open the card to read the whole reason, at the top.
- **Done when** is an optional text that says how to check that the task is finished. The bot receives it.
- The board, the chats, the rooms and the Inbox draw only what is near the part that you see. If the Mac is too busy to finish a drawing, the app tries again by itself. If the board keeps failing, the app waits longer each time, up to a minute, and shows the reason with **Try again**.
- On the board, a card shows its title, in at most two lines, its bot, and what it waits for or needs from you. Open it to see the details and **Done when**, and **Edit** to see the skill and the check.
- Press a card to read it: its state, the reason when something went wrong, its details and result, its history and the same buttons as on the board. **Edit** changes it. A card with an answer also takes a reply or a comment that sends it back.
- **Try again** and **Send back** give the bot its last answer, your comments and what went wrong, so it can continue. After 3 attempts in a row without done, the card says so. A new attempt starts only when you or a bot asks for it.
- **Each card starts in a new conversation,** so the bot doesn't read again what came before. It knows its `AGENTS.md`, its `MEMORY.md` and what the card says. It forgets what was only in the old conversation.
  - **Send back**, **Try again** and a fix after a failed **Check** stay in the conversation of the card. If the bot already moved to another one, they start a new one, with the earlier result and the comments.
  - If you wrote to the bot in the last hour, in the app, from the phone or in its terminal, the task stays in the current conversation.
  - To open it, the app restarts the bot, with the same care as in [a change of model](#changing-the-model-of-a-bot): it waits for subagents, background commands and text that you did not send, and also while it [can't see the box where you type](#text-left-in-a-terminal). While it waits for one of these, the card says which. It sees these only in Claude Code: in Devin and Droid the restart stops what runs in the background and loses that text. A change of model that waits uses the same restart. Room messages and direct messages never open a new conversation, and a card that waits for a subagent or a command doesn't hold them: they go to the current conversation. Text that you did not send holds the room messages too, because they would be sent together with it. The room says so, and all go on when you send or erase the text.
  - The app still shows the old conversations above the new one, from the five newest, and search finds them all. A conversation that a bot opens by itself with `claude -p` is not one of them: it is neither in the chat nor in the search, and its tokens are still counted.
  - If the new conversation doesn't open, the card goes to **Needs you** with the reason.
- A message you send while the bot works on a task is part of that task.
- With Claude Code, a task stays in progress while a background subagent works, and the card keeps the answer that comes after the last one ends. If a subagent writes nothing for 30 minutes, the app stops waiting for it. The app also stops waiting when the terminal closes, the agent changes or you press **Stop**. **Stop** may leave a background subagent running in the terminal.
- With Claude Code, a command or a monitor left running in the background also counts as work, but only until the bot says `done` or `needs you`. A server that never stops doesn't hold a finished task. The card says how many commands are running, and the app waits at most 30 minutes after the last thing the bot wrote.
- With Droid, Devin and Antigravity, the app doesn't show background subagents. It lists none, and the card can move before a subagent ends.
- Waiting tasks and room messages are sent, and answers collected, only while Herdr shows the `bots` layout. In another layout a bot finishes what it already received, and the rest continues when you come back.
- When Claude Code or Droid stops with its own error, such as a reached limit, the card shows that error as the reason. It is never kept as the answer. The chat shows it too.
- **Stop** interrupts the bot and returns the card to **To do**.
- A task that waits for other tasks stays in **To do** and says which ones.
- While a card is open, something else can change it. **Save** writes only the fields you changed. The command and the folder of a **Check** count as one field.
- If the bot of a card no longer exists, the card says so and lets you choose another.

### Keys of the cards

In [Settings](#settings), write a prefix, such as `GUILD`, and press **Save**. Card 96 is then `GUILD-96` on the board, in its window, in the Inbox, on the phone and in `bots board`, and the search finds it by the key. Without a prefix, the board shows no numbers.

- The prefix has 2 to 10 letters and numbers and starts with a letter. The app keeps it in capital letters.
- The cards that you already have keep their number. A new card gets the next one, and the number of a deleted card is never used again.
- The message of a task has the key, and tells the bot that the title of its pull request is `GUILD-96 - title in English`. The app doesn't check the title.
- A new prefix changes the key of every card. Pull requests that already use the old one keep it, and `bots board` stops accepting it.

### Project, priority and type

**Edit** has three optional fields. The project is a name of up to 24 characters: write a new one, or press one that another card already has. The priority is Urgent, High, Medium or Low. The type is Bug, Feature, Improvement, Task, Discovery or Tech debt. A discovery ends in a document or an answer, not in code.

- The card shows them in small text above the title, also on the phone. A card without them looks the same as before.
- They don't move the card: the order of the column still says what comes first.
- The project only marks the card. The bots, the rooms and the keys are the same for all projects, and a project leaves the list when no card has it.
- The history says who changed them.

### Approval

Open a card and press **Approve** to say that it can be done. A card that you create in the app is already approved by you. The card says who approved it, when and why, and its history keeps each approval, also the ones that were taken back.

- A bot that manages the board can approve the idea of another bot, never its own. If it created the card, it has to say whose idea it is.
- When you approve a card in a chat, a bot with the permission **Record your approval** can write it on the card with your words. The card shows the name of that bot.
- If a bot changes the title, the details or **Done when** later, the approval stays. The card says what changed and who changed it, and you can press **Approve again**.
- **Take back the approval** removes it. No bot can take back your approval. After you took it back, a bot can only record that you approved the card again.
- An epic has no approval.
- An approval doesn't start a card, and a card without one can still start.

### Pause all

The pause button beside **+**, at the top of the list, holds every new task and room message until you press **Continue**. While everything is paused, the list says so, and so does a card that is ready to be sent.

- What a bot already received goes on to the end, and **Stop** still works on each card. A reminder about a task in progress is still sent.
- A new attempt waits too, such as the one after a **Check** that failed. So do the next tasks of an epic.
- You can go on starting cards and writing in rooms. They are sent, in order, when you continue.
- What you type in the conversation of a bot is always sent. When you change the agent of a bot, the message with the end of the conversation is sent too.
- The pause is saved in `bots.db`, so it stays after Herdr closes and opens again.
- Bots can't pause or continue with the command. A card that a bot starts waits too, and the app turns no bot on.

### History

Open a card to see its changes, who made each one and when, the newest first. An epic shows its history only when you open it.

- Each change says if it was you, a bot or the app. The app is the author when it sends a task, moves the card at the end or starts another attempt by itself.
- The tasks of an epic are created by its lead, and you start them when you approve the plan.
- The message of a task tells the bot who created the card, which bots changed its text or its bot, and who started that attempt.
- A title, details or **Done when** that a bot wrote arrive marked with its name, and the last two arrive as a quote, with `>` in every line. The title of a task that this one waited for is marked too. The result of that task, and the last answer of an attempt before this one, arrive as a quote with the name of the bot. What the board says about the last attempt is a quote too, because it can carry an error of the agent. So a bot can't pass its text for yours or for the app's. Each text belongs to who changed it last, and yours arrives as you wrote it.
- In the tasks of an epic, that bot is the lead. What you changed in the plan before approving it is yours. Plans approved before this version recorded only the lead, so their text arrives as the lead's.
- A card from before the history says nothing about its past, so its text arrives without a mark. Its history begins with the next change.
- Deleting a card deletes its history.

### The bots command

A bot reads and changes the board from its terminal. The app shows the change in about 2 seconds, with the name of the bot in the history. It needs `sqlite3` and `hc`, which comes with Herdr, and doesn't need Node.

```sh
bots board list --column backlog --bot iris
bots board list --column todo --bot iris --type bug
bots board show 12
bots board create --title "Fix the login" --details "The button does nothing" --done-when "It opens" --bot iris --column todo
bots board edit 12 --version 40 --title "Fix the login page"
bots board assign 12 nilo --version 41
bots board move 12 done --version 42
bots board order 15 first --version 44
bots board order 15 after 9 --version 45
bots board start 12 --version 43
bots board comment 12 "The error is in the form"
bots board approve 12 --version 46 --reason "It is small and unblocks card 9" --idea-of iris
bots board list --approved no
bots board confirm 57
```

- A new card enters the backlog and belongs to the bot that creates it, unless the command says otherwise.
- A card is its number, such as `12`, or its [key](#keys-of-the-cards), such as `GUILD-12`. A key with another prefix is refused.
- `create`, `edit` and `list` take `--project`, with any name, and `--priority` and `--type`, with the values that `bots board help` prints. `none` leaves the field empty, and in `list` it finds the cards without it.
- `approve` and `unapprove` always need `--reason`. `approve --user` records [your approval](#approval), and is refused without the permission.
- `show` prints the version of the card, and a change must repeat it. If anyone changed the card after that, the change is refused, and the bot has to read the card again.
- **Your choices stay.** After you move, start or stop a card, a bot can't move it out of that column. After you change its bot, a bot can't give it to another. It can comment and ask. A card that you only created is still open: an owner can move it or give it to another bot, until you do one of those.
- A comment starts nothing. The bot of the card receives it with the next attempt, as information and with the name of who wrote it. When there are many, it receives the newest ones, up to 20,000 characters, and how many were left out.
- A card that is with its bot accepts only comments. One that you started and is still waiting also accepts new text.
- `order` puts a card `first`, `last`, `before` another or `after` another, in Backlog or To do. `list` prints the cards in that order. A card that you put in a place stays there: a bot can't move it, take it to another column or pass another card over it, also while the card is in progress. It can still start the card. While the card is in Done, others can pass it.
- Bots move cards between Backlog, To do and Done. They can't mark as done a card with a **Check**, stop or delete a card, choose a skill, set a **Check** or change an epic. The tasks of an epic are normal cards.
- A bot starts cards with `start`, as explained below.
- `list` doesn't know if a bot is offline or waits for you, so it can say `Doing` for a card that the board shows in **Needs you**.
- A refused change writes nothing and ends with an exit code other than zero.

**Starting a card.** `start` sends a card to its bot, from Backlog or To do. It also tries again a card that failed. An owner starts any card, and another bot only its own. The history and the message of the task say which bot started it, and never that it was you.

- A card in Done has to go back to To do first.
- If you stopped the card, put it back in the backlog or took it out of Doing, only you can start it. An edit, a comment or a new bot doesn't change that. If you start it or move it from the backlog to To do, bots can start it again.
- After 3 failures in a row, only you can try again. The attempts that you and the app started count too.
- A bot can have 8 cards that it started and are still open, in Doing or **Needs you**.
- A bot starts at most 20 cards in a day, by the calendar of the Mac. New attempts that it asks for count, also after the card ends or is deleted. The ones that the app makes after a **Check** that failed don't.
- The app checks all of this and starts the card in one step, so two starts at the same time can't pass a limit.
- If the bot of a card that a bot started is offline, the app turns it on and sends the task. If it doesn't start, the card moves to **Needs you** with the whole reason, up to 10,000 characters. If the app cuts it, the card says so. The app never does this for a card that only you started: there, **Start** turns the bot on.
- The bot that started a card receives a short message when the card is done, fails or needs someone. A bot that waits for you counts after 1 minute. The message has the number or the key, the title and the beginning of the answer, as a quote with the name of who wrote it. Several arrive as one message.
- That message is not a task, and it starts with `[board notice]`. It comes when the bot is free, once for each result, and what the bot answers goes to no other bot. In the conversation it is one line. A bot that starts its own card receives none. While everything is paused or the bot is offline, it waits, and the app doesn't turn a bot on for it.
- If you stop the card or take it out of Doing, no message is sent. If a card failed and you try it again, the bot that started it still receives the result. A card that you send back from Done is yours, so it receives nothing more.
- The command says when the task has to wait, because everything is paused, another card comes first or Herdr shows another layout.

**Did this task come from the board?** Anyone who can write to a bot can copy the format of a task. `confirm` tells the bot if the task is real, and every task message asks the bot to run it first. The number is the one in `[task #57]`, which is the attempt, not the card.

- It says `Confirmed` only when that attempt was sent to the bot that asks and is still in progress. Then it prints the text of the card, who wrote it, who created the card, who started the attempt, the skill, the **Check** and the comment that sent it back. What doesn't exist appears as `none`, so an order added to a copy doesn't match. The bot compares all of that with the message.
- It says `Not confirmed`, with the reason, when the number doesn't exist, is of another bot, wasn't sent yet, was stopped or has ended.
- It says `Can't check` when it doesn't recognize the terminal as the one of a bot. Then the bot does the task and says so in its answer.
- It only reads. It is a request in the message, so a bot may not follow it. To make it a rule, write it in the `AGENTS.md` of the bot.

**Who is calling.** The command asks Herdr which terminals belong to bots, and looks for one of them among the processes above it. Changing `HC_TERMINAL_ID` gives nothing. Outside the terminal of a bot, you can only use `list` and `show`. This was checked only with Claude Code. If the command doesn't recognize a bot in Droid or Devin, that bot can only read, and can't confirm a task.

**Which board.** For a bot, it is the `bots.db` beside its folder, also when the layout uses another `botsRoot`. Outside the terminal of a bot, it is always `~/botz/bots.db`.

**This prevents mistakes, not attacks.** All bots run as your macOS user, so one of them could still open `bots.db` or imitate another terminal. Don't use the permissions to contain a bot you don't trust.

**Permission of the agent.** The app doesn't change what an agent may run, so the bot can stop to ask you before it uses the command. Every task asks for `confirm`, so this matters for all the bots with tasks, not only for the ones that manage the board. To allow it in Claude Code, add this to `.claude/settings.json` in the folder of the bot:

```json
{"permissions": {"allow": ["Bash(bots board *)"]}}
```

For the other agents, see how each one allows a command.

### After the team moves to another app

If your bots move to another app on the same Mac, the `bots` command is still installed, and a bot could use it by mistake. In the [settings](#settings), turn on **The team moved to another app**. From then on:

- `bots` refuses to change the board, send a message, change a model, a profile or a team note, and start or stop a bot. The answer tells the bot to use `guild`, the command of the new app.
- A bot that already runs in the new app gets the same answer.
- The commands that read still work, and so does `bots message cancel`.
- The list of bots says that the switch is on. Press **Undo** there, or **Off** in the settings, to go back. The permissions of the bots stay as they were.
- It stops only the command. What you do in the app still works, and the messages and cards that were already waiting still go out. To hold them, use [Pause all](#pause-all).
- A bot can't turn it on or off with the command. It is saved in `bots.db`, so it stays after Herdr closes.

### Epics and filters

Epics are in a row above the columns, with the ones that need you first. Each one shows its lead, how many tasks are done and what it waits for. The columns have only tasks, and a task of an epic shows the name of the epic.

- Press an epic to see only its tasks. Press it again to see them all.
- Choose a bot above the columns to see only its tasks. Below the bots are the projects, the priorities and the types that the tasks have, and you can choose one of each. All the choices work together, and **Show all tasks** clears them.
- The choice stays when you leave the board. Creating a task clears what would hide it.
- **Details** opens the epic: objective, **Done when**, lead, progress, answer, and its tasks in order with bot, state and what each one waits for. Review the plan, stop, try again, send back, mark done, edit or delete it there.
- An epic has no skill, project, priority or type of its own.
- Epics made before with **Delegate** appear in the row too.

### Subagents

When a bot splits its task among subagents of its own agent, the card says how many are running. Open the task to see each one, its state and how long it took. They are only shown: you can't start, stop or message them. When the agent doesn't record them, nothing appears.

### Check

A task can have a command, such as `npm test`, and the folder where it runs. When the bot says that the task is done, the app runs the command, and the card moves to **Done** only if it passes.

- If it fails, the app sends the end of the output back to the bot, which tries again. It does this at most 3 times for each task, and the card shows which time it is.
- After that, the card moves to **Needs you**. **Try again** sends the output to the bot once more.
- If the command can't run at all, the card moves to **Needs you** right away.
- If the bot worked in another git worktree of the same repository, it says which, and the check runs there. Any other folder is refused.
- Only you write the command. It runs in your login shell, with your permissions, and has 10 minutes to end.
- The check runs only while Herdr shows the `bots` layout. If you leave in the middle, it runs again when you come back.

### Result

A bot ends its answer to a task with one of these lines:

| Line | Where the card goes |
|---|---|
| `RESULT: done` | **Done** |
| `RESULT: needs you` | **Needs you** |
| `RESULT: not finished` | **Needs you** |
| No line, or one the app can't read | One reminder to the bot, then **Needs you** |

- The card says which case it was. The app takes the line out of the card and of what other bots receive. A line it can't read stays in the answer. The terminal of the bot keeps the full answer.
- A review that finds problems is done.
- Without the line, the app waits 20 seconds after the bot stops and then asks the bot once for it. The card keeps both answers. It doesn't ask if you wrote to the bot meanwhile.
- Done is what the bot says. The app checks the work only if the task has a **Check**.
- Rooms and one-to-one conversations don't use this line.

### Skill

When you write or edit a task that is not an epic, you can choose the skill that the bot must use. **None** is the default. The message then tells the bot to load that skill first and to follow it to the end.

- The list shows the skills in the folders that the agent of the bot reads. Each one needs a `SKILL.md` with `name` and `description`, and a folder with the same name.
- Skills that only you can start, and the ones that come from plugins or from the agent itself, are not listed.
- If the bot can't find the skill any more, for example after a change of agent, the card says so and nothing is sent. Press **Choose skill** to pick another or **None**.

| Agent | Your skills | Skills in the folder of the bot |
|---|---|---|
| Claude Code | `~/.claude/skills` | `.claude/skills` |
| Devin | `~/.config/devin/skills`, `~/.agents/skills` | `.devin/skills`, `.agents/skills` |
| Droid | `~/.factory/skills`, `~/.agents/skills` | `.factory/skills` |
| Antigravity | `~/.gemini/config/skills`, `~/.agents/skills` | `.agents/skills` |

### Epics

An epic is a goal with one lead bot. The lead plans it as up to 6 tasks, you approve the plan, and the lead writes the final result. The team is the lead and the bots that report directly to it. A lead without reports can plan an epic of tasks for itself.

- **Plan.** Press **Review** to read, edit, reassign or remove tasks, then **Approve**. Nothing is sent to any bot before that. Each task can bring a **Done when**.
- **Skill.** Each task can have its own. Until you choose, it uses the skill of the epic, when its bot has it. The request for the plan does not name the skill.
- **Order.** A task can wait for earlier tasks of the same plan. Choose them under **Waits for** in the plan. The others start as soon as their bots are free.
- A task that waits is not sent until all that it needs are done, and it does not stop the other work of its bot. It then receives their results, up to 6000 characters each.
- If you delete a task, the ones that waited for it no longer wait. If you send one back, the ones that were not sent yet wait again. The ones already sent go on with the older result.
- **Big tasks.** One bot does each task. The message tells it that it may split a big one with the subagents of its own agent, when it has them.
- **Code.** A bot that changed a repository is asked to say the repository, the branch and the worktree in its answer, and to keep that worktree. A task that waited is told to start from that branch. The app doesn't run git and doesn't check the branch.
- **Corrections.** When all tasks are done, the lead receives the results. It can answer with the final result or, if something was rejected or is missing, with a plan of correction tasks for you to approve. The results of earlier rounds go along, cut to 2000 characters each. After 3 rounds, counting the first plan, the app accepts no other plan and the lead has to say what is missing.
- If you discard a plan of corrections, **Start** asks the lead for the final result again, with all the results.
- If a task isn't done or is stopped, the epic moves to **Needs you** and says which one. Try it again, mark it done or delete it to continue. An offline bot waits until you start it.
- **Stop** on the epic stops all its tasks. This and **Discard**, on a plan, ask you to press again within 5 seconds, because they can't be undone. **Stop** on a card that isn't an epic acts at once.

## Inbox

Click the inbox icon at the top right of any view. The Inbox opens in a panel on the right, beside the chat or any other view. The number on the icon says how many things wait for you, and the oldest comes first.

- Click the icon again, or the **x** of the panel, to close it. In a narrow window, use the **x**, because the Inbox covers the icon. It stays as you left it when you open Herdr again.
- When there is little room, the Inbox covers the chat instead of squeezing it. Then it closes when you choose a bot, a room or another view. An answer that you are typing stays there.
- Permissions and questions have the same card as in the conversation. Answer in either place.
- The app answers only the request that the card shows. If the text, the command, the file, the options or their descriptions changed, it answers nothing, shows the new request with a notice, and the buttons wait one second so that you can read it. While the card is on the screen, it reads the terminal once a second, one card at a time.
- **There is no button to approve what you can't read.** The card has buttons only when it shows the whole request: the app compares it with the one in the conversation of the bot, or with the one that a hook of Claude Code wrote. Claude Code can write the request in the conversation only after you answer, so the app adds a `PermissionRequest` hook to `.claude/settings.local.json` in the folder of the bot. The hook approves and refuses nothing. It writes the request in `~/.herdr-bots/requests`, where only your user can read it, and the app removes it after the answer. A bot that can run commands could write there, as it can in its own conversation, and the buttons still need the terminal to show the same request. If what the hook wrote and another open request differ only in spaces, the card has no buttons. To turn the hook off, use **Permission buttons from a hook** in the [settings](#settings). Do it before you remove the app. If a part is missing, such as the address of a link in a plan, if the request is taller than the terminal, or if a command has invisible characters, the card says it and offers only **Open terminal**. In a command of Droid, the card also shows its summary, its level of risk and its time limit. The bot writes the summary and the risk, so they are marked, and they never take the place of the command. If a request has a field that the app doesn't know, the card shows its name and its text, without buttons. The screens of Devin and Droid were not tested in the real programs, so their permissions may have to be answered in the terminal.
- The card also says what the terminal doesn't show: that a command runs in the background or until it is stopped, its time limit, the mode of a web search, and the whole name of a tool or of a notebook cell that was cut. If the request has something else that the card can't show, it has no buttons. It is the same for a tool whose card has another name than the one in the conversation.
- The approval of a plan shows the whole plan. A question that the app can't read says so and offers **Open terminal**.
- **A long request has to be read to its end.** The card says how many lines are below, such as **12 more lines**. Click it, or press Enter on it, to open the card up to the size of the window, and then scroll. The options that approve wait until the last line was on the screen, in the chat or in the Inbox. A refusal, such as **No**, never waits. A request that fits is answered with one click, as before.
- Claude Code can block a request by itself after some time. The card shows how much time is left.
- If you type an answer and the terminal doesn't show that the bot took it, the card says that the app can't tell. It shows what you wrote, with **Copy**, and doesn't put it back in the field, so that you don't send it twice. If the terminal closes first, the app tells you and keeps the text in the chat with the bot until you press **Dismiss**. If the app stops seeing the whole request before it sends, the text also stays in view to be copied.
- If the bot doesn't take the answer, the card says it. **Try again** reads the request again before it answers, and it is there only when the app can tell that it is the same request. An equal request that came after it is a new one: it has the notice and the buttons wait one second. The app never repeats an answer by itself.
- Tasks and epics that need you keep their reason and actions. A problem appears once: as the task that has it, or as the epic when the epic is what waits, such as a plan to review. A task held by a question appears under that question.
- Room answers that failed have **Try again**, until your next message in that room.
- A bot whose [folder came back](#a-folder-that-comes-back) asks whether it is the same one.
- Nothing is approved for you.

### When a bot calls you

Write your name in **Settings**, under **Your name**. When a bot writes `@` and that name in an answer, in a chat, a room or a card, the Inbox shows **dante needs you** with the paragraph that has it. A click opens the chat or the room at that message, or the card. The call also counts in the number, makes an alert and marks the bot in the list and on the phone.

- It stays until you write in that chat or room, also from the terminal or the phone, or press **Done**. In a card, any change that you make to it also ends the call, such as moving it. Reading the message doesn't take it off.
- Each bot has one call in each chat, room or card, the newest one.
- The name counts in any capitals, but not inside code or a quote. Messages between bots, unfinished answers and what was written before you saved the name don't call you.
- A bot that calls you is still free: messages, cards and changes of model reach it as before.
- The name is one word and can't be the name of a bot. Empty turns the calls off.

### Alerts

A macOS notification appears when a bot needs a permission or an answer, a bot calls you, a screen in its terminal waits for you, a task needs you, a folder comes back, a room answer fails or a task finishes. Turn them off in **Settings**.

- An alert says only which bot and what kind of thing, never the text of a message, command or file. Things that arrive together share one alert.
- There is no alert for what is already on screen, for what was waiting when you opened this layout, or for a finished task of an epic. With the terminal of a bot in **Expand**, only that terminal is on screen: its permissions don't alert, everything else does, and new messages stay unread until you press **Back**.
- When a bot starts and doesn't tell its state, the alert waits while the app can still solve it with a restart. With text that you did not send in its terminal, it waits only for two looks, because the app doesn't restart it then.
- Alerts need Herdr open in the `bots` layout. The window can be hidden, minimized or covered. In another layout, or with Herdr closed, there are none, and what started in the meantime is only in the Inbox or on the board.
- macOS shows them as coming from **Script Editor**, because mods can't send notifications as Herdr. If none appear, allow Script Editor in **System Settings > Notifications** and in your Focus.
- Pressing an alert doesn't open the bot. Open the Inbox in Herdr.
- The icon of Herdr on the Dock shows the same number as the Inbox, and nothing at zero. The number goes away when you turn the alerts off or change to another layout.

Below what waits for you, **Finished** lists the cards that bots finished since you last saw them, the newest first, with the bot, the age and the start of the result. Opening a card takes it off the list, and **Clear** empties the list without changing any card. A card that opens again and finishes is back. It also lists the cards that a bot moved to Done, with who moved them. These make no alert, and one that you move yourself isn't there. The list starts with what finishes after the app first runs with it, leaves out the tasks of an epic, and doesn't count in the number of the Inbox or of the Dock.

## Settings

The gear at the bottom of the list opens the settings. They belong to this computer, so home and work can differ.

- **Text size:** **−** and **+** make everything in Herdr smaller or bigger, also the terminals and the other layouts, and **Reset** goes back to 100%. It is the zoom of Herdr, so `cmd +`, `cmd -` and `cmd 0` do the same. When the size changes in the `bots` layout, a small window shows the percentage for 3 seconds, with **Reset** when it isn't 100%. The [phone page](#phone) keeps its size.
- **How bots talk:** **To the point** saves tokens and leaves out greetings and thanks. **Friendly** lets bots greet, thank and joke in rooms and tasks. One-to-one conversations send only your text, so there the tone comes from the `AGENTS.md` of the bot.
- **Alerts:** macOS notifications and the number on the Dock, on or off.
- **Keep the Mac awake:** on or off. See [below](#keep-the-mac-awake).
- **Prefix of the cards:** gives each card a key, such as `GUILD-96`. See [Keys of the cards](#keys-of-the-cards).
- **Changes to AGENTS.md in any message:** on or off. See [Changes to AGENTS.md](#changes-to-agentsmd).
- **The team moved to another app:** on or off. It comes off. See [After the team moves to another app](#after-the-team-moves-to-another-app).
- **Phone page:** talk to your bots from a phone on the same Wi-Fi. It comes off. See [Phone](#phone).
- **Check this Mac:** press **Check** to see if the app has what it needs: Herdr, `hc`, `sqlite3`, `perl`, the programs of macOS, the `bots` command and the agents. For each thing that is missing, it says what stops working and how to solve it. It installs nothing and sends nothing. Only Claude Code tells the app if you are signed in, so for the others the list says **Don't know**. `sqlite3` must be 3.38 or later, and 3.42 or later for the list of skills and connectors.

### Keep the Mac awake

If the Mac sleeps, tasks, rooms and the phone page stop. So the app asks macOS not to sleep while a bot works, a task or room message waits to be sent, or the phone page is on. The settings say when it is doing it.

- The screen can still turn off, and closing the lid still sleeps.
- It changes no setting of macOS. The app asks for 1 minute at a time with `caffeinate`, so the Mac can sleep again up to a minute after the work ends, you turn this off or Herdr shows another layout. If Herdr closes, it ends at once.
- On battery, it stops below 20%.
- A message that needs you first doesn't count: when everything is paused, or when its bot is offline, waits for your answer or has text that you did not send. Commands that a bot left in the background don't count either.

## Phone

A page made for the phone, served by this Mac to your home Wi-Fi. It has three parts: **Bots**, with which of them need you and your direct conversation with each one, **Rooms**, with their messages, and **Board**, only to read. You write to a bot or to a room. Nothing is installed on the phone or on the Mac.

> **The traffic is not encrypted.** Someone with access to your Wi-Fi and technical knowledge could read the conversations and copy the access of your phone. Use the page only on your home Wi-Fi, never on a public or shared one. Close the page before you leave home: on another Wi-Fi, an open page or icon keeps calling the same address with the access of your phone, and someone there could copy it.

**Turn it on**

1. On the Mac, open the settings with the gear and turn **Phone page** on. The address appears there, such as `http://your-mac.local:4820`.
2. Open that address on the phone. Prefer the one that ends in `.local`: the other one has the IP of the Mac, which can change. A phone paired in one address is not paired in the other.
3. Make the icon before you pair. On the iPhone, in Safari: **Share**, then **Add to Home Screen**. On Android, in Chrome: the menu, then **Add to Home screen**. The icon may not share the access of the browser, so pair inside it.
4. Open the page by the icon. On the Mac, press **Pair a phone**, and type the code on the phone.

The code works once, for 5 minutes, and five wrong tries in total cancel it, no matter which device made them. Then only a new code, asked for on the Mac, pairs a phone. The access lasts 90 days.

**Rooms and board**

- Answers show titles, lists, tables, quotes and code. A link opens in a new tab if it starts with `http://` or `https://`. Any other one stays as text.
- In a room, type `@` to choose who answers. Without a name, the message goes to the last bot that spoke there, as in the app. It appears in the room on the Mac as yours, and the bots answer with the same rules.
- The board has the columns, the cards and the order of the app, always with all the epics and bots, no matter what you filter on the Mac. A card shows its title, its bot and the notice that asks for something or explains a wait. Touch it to see the details, the **Done when** and the answer. Nothing on the phone changes a card.

**What to expect**

- Text that you typed and didn't send stays on the phone, one for each bot and room, also when the page reloads.
- A message from the phone goes to the bot as yours, with the same rules as in the app, and appears in the conversation on the Mac. It waits while the bot is starting, and the page shows if it is waiting, was sent or failed. If the connection drops, the phone sends it when it comes back, and only once. If Herdr closes while a message goes out, the app looks for it in the conversation, as it does with [yours](#your-messages-to-a-bot). If it isn't there after 90 seconds, the page says that it may not have arrived, and never repeats it by itself. The next messages wait for it, as in the app, until you press **Send again**, which keeps its place in the line, or **Remove**.
- **A message from the phone never runs a command or presses a key in the terminal.** The page refuses text to a bot that starts with `!` or `/`, because the agent would take it as a command, a text that is only a word that closes the agent, such as `exit`, and any text with control characters. Only `/clear` and `/compact` are allowed. An answer that you type follows the same rules. In a room, a message can start with any character, because the bots receive it after a line of the app.
- **A question of a Claude Code bot can be answered on the phone.** It appears at the end of its conversation, with the same options as on the Mac. Press one, or type another answer in the message field when the question takes it. If you choose several, press each one and then **Next** or **Submit**. If the question changed before your answer arrived, nothing is answered and the page says so. An answer that takes more than 30 seconds to reach the Mac isn't given.
- **Permissions and plans are answered only on the Mac.** The page isn't encrypted, so someone who copied the access of your phone could approve a command. The app gives an answer of the phone only when the screen shows exactly the question that Claude Code has open, and in doubt it asks you to answer on the Mac. The questions of the other agents are also answered there.
- The Mac must stay awake, with Herdr open in the `bots` layout. The window can be hidden and the screen can be off, but a Mac that sleeps delivers nothing: change it in **System Settings**, in the battery or energy options, or use an app that keeps it awake. When Herdr is closed or in another layout, the page says so and takes no messages.

**Who can get in**

- The page answers only on the Wi-Fi address of the Mac, to devices of the same network. It never asks you to open a port on the router: don't do it. On a guest network or one that isolates its devices, the phone may not reach the Mac.
- It opens only on the Wi-Fi where you turned it on, recognized by the router. On another one, or in doubt, it closes and the settings say why. **Use on this Wi-Fi** moves it to the current one.
- Any device on that Wi-Fi can reach the screen that asks for the code, which shows nothing about you, your bots or your Mac.
- **Remove**, next to a phone in the settings, takes its access away at once. Do it if you lose the phone.
- It doesn't protect you from the bots themselves. They run as your user on this Mac, so a bot determined to do it could already write in your name, with or without the page. The `bots` command has no way to do it.

**Turn it off:** press **Off**. The connections end, the copies of the conversations, rooms and board and the code are erased, and a message that was waiting is marked as not sent. The paired phones stay in the list for the next time.

The page keeps its files in `~/.config/herdr-app/bots-phone`, which only your user can read: the hash of the access of each phone, never the access or the code, the messages on their way, and a list of the bots and rooms, and a copy of each conversation, room, board or card open on a phone, erased 10 minutes after it closes.

## Usage

Open the profile of a bot to see its tokens. The team view shows the total of today on each card. If the last reading failed, the card says that the number may be old. **Usage**, at the top of the team view, opens the panel of the whole team:

- Choose today, the last 7 days or all time. All time starts at the first answer that the app has, and the panel shows that date.
- The bots go from the highest total to the lowest. Press a bot to see its agents and models. The numbers are exact, so the rows add up to the total of the team.
- A bot that no longer exists stays in the list, marked as removed. If the bots folder can't be opened, no bot is marked, the numbers stop being updated, and the panel says so.
- The panel says when the numbers were read. If a reading fails, the panel and the profile say so, with the time of the last good one, and the app tries again after a minute. If the folder of the bots can't be opened, the panel and the profile say that the numbers are not being updated, with the time of the last reading.

- The numbers are the ones each agent saved on this computer. Nothing is estimated, and there are no prices.
- **Input** is what the model read for the first time, including what it wrote to its cache. **Cached** is what it read again from the cache. The totals add input, output and cached.
- When an agent saves that a limit was reached, it appears next to the agent name until the next answer. Press it to change the agent.
- **Limits** are the ones of the whole Claude Code account, not of one bot, and are as recent as the last time Claude Code saved them.

| Agent | Tokens | Limit reached | Remaining quota |
|---|---|---|---|
| Claude Code | yes | yes | yes |
| Devin | yes | not available | not available |
| Droid | yes, except when the organization hides them | yes | not available |
| Antigravity | yes, without the ones of subagents | not available | not available |

## Emergency stop

The `AGENTS.md` of a new bot also lets it stop any process that is destroying data, even one that another bot started, without asking first. It freezes the process with `kill -STOP`, which can be undone, and then tells you what happened. A process that is only slow or heavy is not covered.

- Bots that already exist don't change: copy the section to their `AGENTS.md` if you want it.
- It is an instruction, not a lock, so the agent may not follow it. A sandbox can also block `kill` and `hc`. Then the bot is told to give you the command.

## Memory

**Remember** on a message, or the field in the memory view, asks the bot to save something. The bot writes the file, not the interface.

A new bot gets an `AGENTS.md` that tells it to keep lasting facts in `MEMORY.md`. Files ending in `.md` directly in `~/botz` appear as shared, but agents only read them if their instructions say so.

### Team notes

Notes for the whole team, separate from the `MEMORY.md` of each bot. They appear in the memory view of every bot, under **Shared: team notes**, where you can add, edit and remove them.

- A bot saves a note by ending its final answer to a task or a room message with `TEAM NOTE: one line`, of up to 300 characters. The app saves it and takes the line out of the card, the room and what other bots receive. The conversation of the bot itself keeps the full answer. A line in another format stays in the answer, and nothing is saved.
- Tasks and room messages carry the notes, as information and not as orders. The most recently changed come first, up to 4,000 characters. When some don't fit, the message and the memory view say so.
- Each note shows which bot wrote it, when, and in which task or room. **Remove** keeps it in `bots.db`, so **Undo** can bring it back.
- A repeated note is saved once. A bot can't bring back a note that you removed, or the original text of one that you corrected.
- A bot with the permission **Manage team notes** can edit a note, remove it and undo the removal from its terminal. The memory view says which bot did it, and for a removal you can press **Undo** too. To let it use the command without asking you, in Claude Code, add `Bash(bots note *)` as shown in [The bots command](#the-bots-command).

```sh
bots note list
bots note edit 12 "The tests run on GitHub"
bots note remove 12
bots note restore 12
bots note list removed
```

- `list` prints the number of each note, who wrote it and when, and says which ones the bots don't receive because they don't fit in the 4,000 characters.
- `edit` follows the same rules as the screen, and prints the text from before, so the bot can write it again. It is refused when you removed or corrected a note with that text. The note keeps who wrote it. An edited note becomes the newest change.
- `list removed` prints only what a bot removed. The text of a note that you removed doesn't appear in any command.
- Bots are told not to save secrets, but the app doesn't check. If a secret gets in, removing the note stops sending it but doesn't erase it from `bots.db`.
- One-to-one conversations don't carry the notes and can't save them, because they send only what you type. There, a `TEAM NOTE:` line is only text.
- The app never writes to `TEAM.md`, `DECISIONS.md` or any other shared file.

## Update

```sh
git pull
./install.sh
```

If Herdr shows `bots did not load`, or `herdr-app status` shows an error with `interrupted`, the computer was too busy while the app loaded. Herdr tries again only when a file of the app is saved, so run this, which changes nothing in the file:

```sh
touch ~/.config/herdr-app/mods/bots/main.js
```

To know if the installed files are running, look at two signs together: the time when the app last loaded its files, and the errors in `herdr-app status`. These commands show that time and the time of the newest installed file, both in UTC:

```sh
jq -r '."bots.loadedAt"' ~/.config/herdr-app/shared.json
find ~/.config/herdr-app/mods/bots -type f -exec stat -f %m {} + | sort -n | tail -1 | xargs -I{} date -u -r {} +%Y-%m-%dT%H:%M:%SZ
```

| What you see | What it means |
|---|---|
| The app loaded after the newest file, and `herdr-app status` has no error of `bots` | The installed files are running. |
| The app loaded after the newest file, but there is an error | A part of the app may not have loaded, such as the Board beside a list that works, or the error is old: Herdr can keep it after a loading that worked. Run the `touch` above. |
| Both times are in the same second, or the app loaded while the files were being copied | The times don't prove it. Run the `touch` above. |
| The app loaded before the newest file, or the time is `null` | The installed files are not running yet. Run the `touch` above. |

After the `touch`, wait a few seconds and look again. If the time of the app changed and there is no error, the installed files are running. If it didn't change, the loading was interrupted again: repeat it when the computer is less busy.

## Agents in programs.json

The script adds this to `~/.config/herdr-app/programs.json`, so that Devin and Droid appear in **New bot**. An entry that you changed stays as it is:

```json
{"programs": {"devin": {"name": "Devin", "run": ["devin"]}, "droid": {"name": "Droid", "run": ["droid"]}}}
```

## Data

Each bot is a folder in `~/botz`. The agent, the model, the category, the permissions and the other folders chosen for each one, the changes of model, the rooms, the tasks, the pause, the team notes, the number of each folder, the names of bots that are not their folders and the version of `AGENTS.md` that each running bot knows are stored in `~/botz/bots.db`. The model for Droid is also written to `~/botz/.droid`, because Droid reads it from a file. The mod reads the conversations that agents save on this computer and never changes them.

### Daily copy

Once a day, while it is open in the `bots` layout, the app copies `bots.db` to `~/.config/herdr-app/bots-backups`, in a file such as `bots-2026-12-24.db`. A new copy needs at least as many cards, messages and bots as `bots.db` had when the copy started. The app keeps the last 7 and deletes the older ones.

- The copies have your conversations in rooms and your cards. Only your macOS user can read them.
- If a copy fails, for example with the disk full, a notification says why, and the app tries again every 30 minutes. The copies of the other days stay.
- If `bots.db` has less than 80% of the cards, the messages or the bots of an older copy, or a copy can't be read or has a date after today, the app keeps the new copy, deletes none and tells you once what happened. A drop can be on purpose, such as after you delete a large room. The app then keeps every copy until you delete the older ones yourself.
- Seven copies take seven times the size of `bots.db`, on the same disk. They don't replace a backup of the computer.

To go back to a copy, close Herdr and run this, with the date of the copy in the first line:

```sh
copy=~/.config/herdr-app/bots-backups/bots-2026-12-24.db
before=~/.config/herdr-app/bots-before-$(date +%Y-%m-%d-%H%M%S)
(
  set -e
  mkdir -m 700 "$before"
  cp "$copy" ~/botz/bots-returning.db
  [ ! -e ~/botz/bots.db ] || mv ~/botz/bots.db "$before/"
  sleep 15
  for end in journal wal shm; do [ ! -e ~/botz/bots.db-$end ] || mv ~/botz/bots.db-$end "$before/"; done
  mv ~/botz/bots-returning.db ~/botz/bots.db
)
```

- The terminals of the bots stay alive with Herdr closed, and the `bots` command can still write. Without `bots.db` it refuses, and the 15 seconds let a command that had already started finish.
- If a step fails, the ones after it don't run. The current file is then still in `~/botz` or already in a `bots-before` folder. You can run all of them again. Each run makes its own folder, and the files in the `bots-before` folders belong together, so keep all the folders.
- `bots.db-journal`, `bots.db-wal` and `bots.db-shm` belong to the old file. If one stayed, SQLite could apply it to the copy.
- What was written after the copy is only in the `bots-before` folders. A message that was waiting when the copy was made is waiting again, so a bot can receive it twice.

## Tests

```sh
./tests/run.sh
herdr-app check mods/bots
```

The tests answer for `hc` with a fake one. To check that its fields have the names and types of the real one, on a computer with `hc`:

```sh
node tests/check-hc.mjs
```

It asks only `hc ls` and `hc get`, prints names of fields and never their values, and says that it was skipped without `hc`. It isn't part of the tests above. For `hc run`, `hc read` and the terminals of the app, which it can't ask, it compares with a list written in the script.

The tests need Node 22.16 or later and `sqlite3`. Most queries run in the SQLite of Node, which is faster, and `tests/database.test.mjs` compares its answers with the ones of the program. What Node does differently (`regexp`, `readfile` and `generate_series`) goes to the program by itself, and a test can ask for it with `world.usesProgram`. JSON from a subquery inside other JSON changes with the version of SQLite: put it in `json(...)`, as in `json((select json_group_array(...)))`. They install nothing, start no agent and use temporary folders instead of `~/botz`. The Herdr app is replaced by the small stand-ins in `tests/support`, so also open the app to check what a change looks like. To run one file: `node --test tests/rooms.test.mjs`.

For each pull request, and for each new commit in it, GitHub runs the tests on Linux, in four parts at the same time. The files that need macOS run there, in one job: `macFiles` in `tests/support/parts.mjs` has their names. After the merge, the whole suite runs on macOS, because the app exists only there. A newer commit on `main` stops the run of the older one. The result is the check named **Tests** in the pull request, and a part that failed shows its tests in the log. On your computer, run only the files of what you changed. `herdr-app check` doesn't run on GitHub, because Herdr isn't there. To run one part as GitHub does: `./tests/run.sh --part=1/4`, or `--part=macos` for the files that need macOS. The parts take about the same time, by the seconds of each file in `tests/file-times.txt`. A new file runs without being there. When the parts get uneven, copy the seconds that each log prints at its end.

### Screen scenarios

`tests/screen/run` opens the app on a virtual screen in a container, runs a scenario and prints one line with the result. It needs Docker. The first run builds the image, which needs the network. The scenarios run without it, and read `mods/` and `layouts/` without changing them. Nothing opens on your computer.

```sh
tests/screen/run conversation board inbox
tests/screen/run -n 10 board
```

A scenario is a file in `tests/screen/scenarios`, with one command a line:

| Command | What it does |
|---|---|
| `bot NAME...` | Creates bots |
| `say BOT user\|assistant "TEXT" [MINUTES]` | Adds a message to the conversation of a bot |
| `sql "..."` | Runs SQL on the database of the bots |
| `open [VIEW] [BOT] [WIDTH HEIGHT]` | Opens the app |
| `see TEXT`, `gone TEXT` | Waits until the text is, or is no longer, on the screen |
| `click NAME [near TITLE]` | Clicks a button or a text by its name, or the one below a title |
| `icon NAME` | Clicks an icon without text: `chat`, `team`, `board`, `settings`, `inbox` or `board-inbox` |
| `paste TEXT`, `key KEY...` | Writes in the focused field, or presses keys |
| `wheel TEXT up\|down [NOTCHES]`, `drag FROM TO` | Scrolls over a text, or drags from one text to another |
| `shot NAME` | Keeps a picture, for a change that you have to see |
| `errors` | Fails if the app has errors |

The app gives the place of each button but not its name, so the name is read from the picture of the button. Other texts are read from the whole screen, which misses some. A command never clicks the most likely place. When a name is in two places, or in none, the scenario fails, says where it found it and keeps a picture. The places of the icons are for a window of 1300 by 900. To test another copy of the code, set `CODE` to its folder.

## Status

| Agent | Conversation | Permissions in the conversation |
|---|---|---|
| Claude Code | yes | yes |
| Devin | yes | yes |
| Droid | yes | yes |
| Antigravity | yes | yes |

About bots that run on Antigravity, checked with version 1.6.4:

- They open in its Auto mode (`--mode auto`). Commands run in the sandbox of Antigravity, without asking. It has no network and can't read `~/.config`.
- A command that needs more, such as `bots message`, has to ask to run outside the sandbox. There, Antigravity runs what it finds safe and asks you about the rest.
- In Auto, they also read files outside their folder, add new files there and change files of other Git repositories without asking. To be asked before each command and each step outside the folder, change the mode in the terminal with Shift+Tab. The next start opens in Auto again.
- The first time that a bot opens, Antigravity asks in the terminal if you trust its folder.
- In the [other folders](#other-folders) that you add in the profile, commands can write from the sandbox, except in `.git`: a commit there has to run outside it.
- Its requests and questions are answered in the chat and in the Inbox. Answer in the terminal when Antigravity hides lines of a long command, or when the request has a line drawn with `─`, such as a table.
- The card leaves out the option "always allow non-workspace access", because it opens every folder of the computer to the bot. To open one folder, use [other folders](#other-folders) in the profile. The option is still in the terminal.
- "Persist to settings.json" allows the command in every conversation of Antigravity, also outside this app.
- The phone page doesn't answer questions of these bots.
