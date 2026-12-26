# Direct chats

The direct chat list shows every user the current account has exchanged messages with, newest conversation first. It also includes a chat opened on this device before the first message. Saved Messages is the chat with oneself.

A user can pin any of those chats. Pins belong to the account, live on the server, and stay in the same order on every device. There is no pin limit. Pinning a user with no direct chat is rejected. A pin is dropped when that direct chat no longer has messages.

Pinned chats stay at the top of the list in the user's order and show a pin icon on the row. Unpinned chats stay below, newest conversation first. Pinned chats can be reordered by drag-and-drop. The context menu of a direct chat offers Pin or Unpin and Mark as unread. A chat that exists only on the current device, before the first message, has no context menu. The open direct chat header offers the same menu once the chat exists on the server. Mark as unread behavior: [Chat reading](CHAT_READING.md).

A pin, unpin or reorder on one device updates the other sessions of the same user. Deleting the last message of a direct chat drops that pin and the unread marks on that chat, and updates the other sessions.

```mermaid
flowchart TD
  List[Direct chat list] --> Pinned[Pinned chats in user order]
  List --> Regular[Other chats newest first]
  Menu[Chat context menu] --> Pin[Pin or unpin]
  Pin --> Server[Server stores pins]
  Server --> Devices[Other devices of the same user]
```
