# Changelog

What changed in herdr-bots for who uses it, newest first. There are no version numbers yet, so each section is the day when the change entered `main`. Changes only in tests or in the code are left out.

## 2026-12-23

### Added

- **Who needs you, in the list:** the row of a bot says **Needs you**, with the reason when there is one, or **Offline**. ([#50](https://github.com/joaosantoz/herdr-bots/pull/50))
- **Inbox on the right:** it opens in a panel beside the chat, so you answer a bot without leaving the conversation. In a narrow window, it covers the chat. ([#36](https://github.com/joaosantoz/herdr-bots/pull/36))
- **Tools in the profile:** the MCP servers, skills, plugins and connectors of a bot, with where each one comes from and whether it is on. Keys are never shown or saved. ([#47](https://github.com/joaosantoz/herdr-bots/pull/47))
- **Same bot or New bot:** when a folder with the name of an old bot appears, the app asks you once. Nothing is sent to that bot until you answer. ([#46](https://github.com/joaosantoz/herdr-bots/pull/46))
- **Categories:** give a bot a category in its profile, and the list groups the bots by it. ([#40](https://github.com/joaosantoz/herdr-bots/pull/40))
- **Usage panel:** the tokens of the team and of each bot, for today, the last 7 days and all time. ([#39](https://github.com/joaosantoz/herdr-bots/pull/39))
- **Reply:** quote a message in a chat or in a room. In a room, a reply to a bot calls that bot. ([#38](https://github.com/joaosantoz/herdr-bots/pull/38))
- **Time on every message,** with a line for each day. ([#34](https://github.com/joaosantoz/herdr-bots/pull/34))
- **Phone page:** see the bots, chats and rooms, write to them, and read the board from a phone on the same Wi-Fi. It is off until you turn it on in the settings. ([#14](https://github.com/joaosantoz/herdr-bots/pull/14), [#15](https://github.com/joaosantoz/herdr-bots/pull/15))
- **A new conversation for each task of the board.** The old conversations stay in the chat, above the current one, on Claude Code and Devin. ([#24](https://github.com/joaosantoz/herdr-bots/pull/24))
- **Bots can change the model of other bots,** if you allow it in the profile. The profile shows each change and its reason, with **Cancel** and **Undo**. ([#13](https://github.com/joaosantoz/herdr-bots/pull/13), [#18](https://github.com/joaosantoz/herdr-bots/pull/18))
- **Keep the Mac awake** while there is work. The screen can still turn off. ([#23](https://github.com/joaosantoz/herdr-bots/pull/23))
- **Drafts:** text that you typed and did not send comes back after Herdr closes. ([#25](https://github.com/joaosantoz/herdr-bots/pull/25))
- **Order on the board:** drag cards between columns, and up and down in Backlog and To do. ([#11](https://github.com/joaosantoz/herdr-bots/pull/11))
- **Bots can organize the board** with the command `bots board`, and start cards within limits. Your choices always win. ([#8](https://github.com/joaosantoz/herdr-bots/pull/8), [#10](https://github.com/joaosantoz/herdr-bots/pull/10))
- **Pause everything:** hold every new task and room message until you continue. ([#9](https://github.com/joaosantoz/herdr-bots/pull/9))

### Changed

- **Simpler cards:** a card on the board shows its title, its bot and what needs attention. The rest appears when you open it. ([#12](https://github.com/joaosantoz/herdr-bots/pull/12))
- **A second press** to discard a plan or stop an epic. ([#27](https://github.com/joaosantoz/herdr-bots/pull/27))
- **The text of a bot arrives as a quote** in tasks, so it doesn't pass for your words. ([#9](https://github.com/joaosantoz/herdr-bots/pull/9))
- **Your last message in a room goes whole** to every bot called after it, also in a new conversation. ([#26](https://github.com/joaosantoz/herdr-bots/pull/26), [#32](https://github.com/joaosantoz/herdr-bots/pull/32))

### Fixed

**Messages**

- A message that waited for a bot was lost when Herdr closed. Now it goes out when Herdr opens again. ([#30](https://github.com/joaosantoz/herdr-bots/pull/30))
- A message could be pasted into text that you were typing in the terminal of a Claude Code bot. Now it waits. ([#28](https://github.com/joaosantoz/herdr-bots/pull/28))
- With a menu open in the terminal of a Claude Code bot, a message was lost and could confirm the menu, and a restart could lose text that you typed. Now both wait and say why, with **Open terminal** and a button to go on anyway. ([#31](https://github.com/joaosantoz/herdr-bots/pull/31))
- A failed message held the next ones without saying why. Now it has **Try again** and **Remove**. ([#22](https://github.com/joaosantoz/herdr-bots/pull/22))
- A room message with more than 6,000 characters reached the bot without its end. ([#19](https://github.com/joaosantoz/herdr-bots/pull/19))
- Half an answer of a bot that you stopped was posted in the room, and could call another bot. ([#21](https://github.com/joaosantoz/herdr-bots/pull/21))
- A direct message that ended with `@name` was not sent. ([#7](https://github.com/joaosantoz/herdr-bots/pull/7))
- The text and the path of an image in a message disappeared. ([#37](https://github.com/joaosantoz/herdr-bots/pull/37))

**Bots**

- A new bot with the name of a deleted one started with its role, look, model and conversation. Now it starts clean. ([#41](https://github.com/joaosantoz/herdr-bots/pull/41), [#43](https://github.com/joaosantoz/herdr-bots/pull/43))
- Closing the window during a change of model left the bot off. ([#29](https://github.com/joaosantoz/herdr-bots/pull/29))

**Usage and windows**

- When the usage of a bot can't be read, its card in the team view now says that the number may be old. ([#45](https://github.com/joaosantoz/herdr-bots/pull/45))
- In a small window with zoom, the top of some dialogs was out of the screen. ([#45](https://github.com/joaosantoz/herdr-bots/pull/45))

**On a busy Mac**

- The app could fail to load. ([#44](https://github.com/joaosantoz/herdr-bots/pull/44))
- The board, long chats, rooms and the Inbox could disappear from the screen. ([#17](https://github.com/joaosantoz/herdr-bots/pull/17), [#33](https://github.com/joaosantoz/herdr-bots/pull/33))
- In a narrow window, a long chat opened above its end and stopped following new messages. A search could also stop at the wrong message. ([#35](https://github.com/joaosantoz/herdr-bots/pull/35))
- A change in the size of the window could take a chat, a room or the Inbox away from what you were reading. With a zoom of 125%, the text could also move by itself. ([#51](https://github.com/joaosantoz/herdr-bots/pull/51))

## 2026-12-22

### Added

- **Backlog and history on the board:** a column for what should wait, and who changed each card. ([#6](https://github.com/joaosantoz/herdr-bots/pull/6))
- **Bot Resources** comes first in the list. It interviews you and hires the other bots. ([#3](https://github.com/joaosantoz/herdr-bots/pull/3))
- **Messages between bots** appear as cards in both conversations. ([#1](https://github.com/joaosantoz/herdr-bots/pull/1))
- **Emergency stop:** new bots may freeze a process that is destroying data. ([#2](https://github.com/joaosantoz/herdr-bots/pull/2))
- **Epics:** group tasks, run them in order and filter the board by them.
- **Check:** a command that must pass before a task is done. If it fails, the task goes back to the bot up to three times.

### Changed

- A running bot hears what changed in its `AGENTS.md` with its next task or room message. ([#5](https://github.com/joaosantoz/herdr-bots/pull/5))
- A bot without a description in its profile is described by its `AGENTS.md`. ([#4](https://github.com/joaosantoz/herdr-bots/pull/4))

### Fixed

- The newest messages of a conversation with very large results were missing. ([#1](https://github.com/joaosantoz/herdr-bots/pull/1))

## 2026-12-21

The first version.

### Added

- **The `bots` layout,** with a chat for each bot on Claude Code, Devin and Droid.
- **Rooms,** where you and several bots talk, and call each other with `@name`.
- **Board,** with tasks for the bots, a skill for each task, and plans that a lead divides among other bots.
- **Inbox,** with everything that waits for you, and alerts on the Mac.
- **Profiles,** with role, look, model, thinking level, and usage and limits.
- **Team view,** with who manages whom.
- **Search** in names and in saved messages, without case or accents.
- **Templates,** to save a bot and create others from it.
- **Team notes,** a memory that every bot shares.
- **Settings,** to choose how the bots talk and turn the alerts off.
