# Chat reading

Text rooms and direct messages open at the most useful place in the conversation, and unread counts reflect only messages that were actually seen.

## Opening a chat

The first page has up to 50 messages. Where it starts depends on how the chat is opened:

```mermaid
flowchart TD
  Open[Open chat] --> L{Deep link ?message=...}
  L -- yes --> Link[Page around the linked message]
  L -- no --> Lt{latest: true?}
  Lt -- yes --> Latest[Latest messages]
  Lt -- no --> Un{Unread messages?}
  Un -- no --> Latest
  Un -- "25 or more" --> A1["25 messages before the oldest unread<br/>+ 25 from it"]
  Un -- "fewer than 25" --> A2["All unread messages<br/>+ more preceding history"]
```

The response tells the client the first unread message and whether more pages exist before and after, so the list can load in both directions.

The **unread divider** is placed before the first unread message of the initial (or deep-link) page. It stays put while pages load, messages are read and new ones arrive. It is cleared by read-all or by leaving and re-entering the chat.

## Reading and unread counts

- Opening a chat does not clear its unread count. A message is marked read when at least half of it is visible in the list after scrolling has settled; messages that only scroll past are not marked. Requests are idempotent and are not repeated within the same session.
- A user can mark a direct chat or a text room as unread. The mark is stored for that account and does not change read receipts. The list shows a badge without a count while the chat has no unread messages. Opening the chat clears the mark. A new message in that chat clears every mark on it, and the badge then shows the unread count. A service message does not clear the mark. Deleting the last message of a direct chat drops the marks on that chat. If the chat is open on the device that marks it, the chat closes. Other sessions of the same user receive `UNREAD_MARKS_CHANGED`.
- Service messages do not count as unread messages and are excluded from read tracking.
- The **scroll-to-bottom** button appears when the list is far from the bottom (more than 200 px) or newer pages exist. It shows the unread count; clicking it marks the chat as read and loads the latest page. Scrolling to the bottom alone does not mark everything as read.
- **Read-all** marks other users' messages up to the newest message at that moment as read; messages that arrive later stay unread. It targets exactly one chat, either a room or a direct recipient.

## Realtime and paging

- `UNREAD_COUNTS_CHANGED` replaces the unread counts across all of the user's sessions.
- `MESSAGES_READ` updates read receipts in the chat and in the reader's other sessions.
- Reading messages dismisses matching message, mention and reply notifications that are already displayed on the reader's devices. A batched read does not cancel every queued push that has its own topic. Read-all applies through its message boundary; reaction notifications are not affected. Details: [Notifications](NOTIFICATIONS.md#notification-dismissal-and-replacement).
- While newer pages are still unloaded, live messages are not inserted into the list; they only increase the unread count. Newer pages load until the live tail is reached. Sending a message while behind loads the latest page first, so the message appears at the tail.
- Older and newer pages start loading a few screens before the edge, so fast scrolling keeps going through history without stopping at the top.
- When older history loads, the first visible message keeps its position on screen, including during momentum scrolling on iOS.
- A short chat is shown at the bottom of the list.

- After a socket reconnect the open chat loads the messages it missed, and unread counts, unread marks and chat lists are reloaded: [App resume](frontend/APP_RESUME.md).

Implementation details (virtualization, anchoring, read receipts): [Frontend chat list](frontend/CHAT_LIST.md).
