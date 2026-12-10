# Message drafts

Each user has at most one draft per text room and per direct chat. The draft is the composer HTML only. Attachments and the reply target stay on the device that added them.

The text room list and the direct chat list show a draft text preview and icon when that chat has a draft; the room menu shows the icon only. The hint is the label and the draft text.

The server stores the text as a secret box. A draft is visible only to its author. Opening a chat on another device shows the same text. The draft is written when the chat is left, the app is hidden, or a message edit starts. An empty composer at that moment removes the draft. A new message from the author removes that chat's draft everywhere.

An empty composer does not leave a row. Losing access to a room hides that draft until access returns. Deleting the room, the author or the direct-chat partner deletes the draft.

```mermaid
sequenceDiagram
  participant A as DeviceA
  participant S as Server
  participant B as DeviceB
  A->>S: Save draft
  S-->>B: draft-updated
  B->>S: Clear draft
  S-->>A: draft-updated empty
  Note over A: Idle composer becomes empty
```
