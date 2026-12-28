# Catalog listing: Power Filter Now

Text to paste into the addons.thunderbird.net submission form. Field names and length limits on
the form have not been checked.

## File to upload
`dist/power-filter-now-1.5.2.xpi`. No separate source
archive: the package holds the unminified source.

## Name
Power Filter Now

## Summary
A separate power filter you can run on any set of server and local folders, on demand or automatically.

## Description
Power Filter Now lets you combine multiple folders, rules and targets for more powerful, aggregated filtering. It keeps its own set of rules, separate from Thunderbird's message filters, and runs them across any server or local folders you check.

• Set up folders, rules and triggers in one window. Each rule has its own conditions and actions.
• Run it yourself, or on new mail, when archiving, after sending, or every few minutes.
• Apply to all, unread, read, recent or old mail.
• Preview mode logs what would happen and changes nothing.
• Destinations follow folders you rename or move.
• Sort rules, and export or import your settings.

It can move, copy, forward, delete and change the status of many messages at once. Try new rules with "Preview only" first, and keep backups of mail that matters.

Privacy: the add-on sends no data to its developer and has no analytics. It reads mail in the folders you check, and stores its settings, log and history on your computer. Mail leaves your computer only as you direct, for example by a Forward action.

This add-on uses a Thunderbird Experiment, so Thunderbird asks for full access when you install it. It supports Thunderbird 162 and has been tested on Windows 10 with local folders and a POP3 account. IMAP has not been tested.

<b><i>Power Filter Now is provided "as is", without warranty of any kind, express or implied. It can move, copy, forward, delete and change the status of email, including automatically and on many messages at once. You are responsible for the folders and rules you choose.</i></b>

## Categories
Pick the closest match on the form (something like message or folder management).

## License
Mozilla Public License 2.0

## Homepage
https://github.com/katr/thunderbird-power-filter

## Support site
https://github.com/katr/thunderbird-power-filter/issues

## Support email
Your choice. It may be shown publicly.

## Screenshot
`store/screenshot-main.png` (made-up test data). Caption: Folders, rules and triggers in one window.

## Version notes
An open window now lists folders as soon as they are added. For Thunderbird 162.

## Privacy policy (paste the full text, not a link)
Power Filter Now is made by KATR Software Inc.

What it reads. The messages in the folders you check (headers, and message text when a rule tests
the body), and your folder, account and tag names.

What it sends. The add-on sends nothing to KATR Software Inc. or any other service of its own, and
has no analytics. If you set up a Forward action, Thunderbird forwards the matching messages to
the address you enter, through your own mail account. Moving, copying, deleting and other actions
work with your mail provider as the same actions do in Thunderbird.

What it stores, on your computer only.
- Your settings, in Thunderbird's add-on storage.
- power-filter.log in your Thunderbird profile folder, when logging or Preview is on. It contains
  dates, senders, subjects and the actions taken. A log over 5 MB is renamed power-filter.log.old.
- power-filter-history.json in the same folder: message IDs already copied or forwarded by
  automatic runs, with the destination folder or address.
- A settings file, only where you choose to save one with Export settings.

Removing your data. Clear log empties the current log. Removing the add-on does not delete the
files above; delete them yourself.

## Notes to reviewer
Source: https://github.com/katr/thunderbird-power-filter (tag 1.5.2). Plain JavaScript, no
libraries, no build step beyond zipping, no remote code.

No account or credentials are needed to test. Use any local folder with a few messages: check it,
add a rule, tick "Preview only", click Run Now, then View log.

Why an Experiment (api/implementation.js):
- Runs the user's rules with Thunderbird's own filter engine (temporary filter lists, a custom
  search term to select messages, applyFiltersToFolders), including actions such as ignore or
  watch thread and POP server delete or fetch.
- Archive and after-send triggers have no built-in event: it wraps
  MessageArchiver.prototype.filterBatch and MessageSend.prototype._filterSentMessage, and restores
  both on shutdown.
- Follows renamed, moved and deleted folders (nsIMsgFolderListener).
- Writes a log and history file in the profile. On Windows, "Open log in Notepad" starts
  notepad.exe with the log file path as its only argument; on Mac and Linux, "Open log" opens the
  file with the system's default app. The other button reveals the file.
- Asks about unsaved changes: wraps onclose on the add-on's own window and observes
  quit-application-requested.
Some of this (moving or tagging messages, new-mail events) exists in WebExtension APIs; the
Experiment is used so that rules behave as Thunderbird's native filters do.
