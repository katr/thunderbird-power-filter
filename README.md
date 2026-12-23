# Power Filter Now

A Thunderbird add-on: a separate set of filter rules that you can run across any set of server and local folders, on demand or automatically.

## Install
1. In Thunderbird, open the menu (≡), then **Add-ons and Themes**.
2. Click the gear icon, then **Install Add-on From File…**, and pick `power-filter-now-<version>.xpi` (from the releases page, or build it as below).
3. Thunderbird warns that the add-on has full access to Thunderbird and your computer. It needs this to use Thunderbird's own filter engine.

If you installed an earlier version (before 1.4.0), remove it first. It has a different ID, so this installs as a new add-on, and your saved settings are not carried over.

Open it with the **Power Filter** toolbar button or **Tools → Power Filter Now…**.
If the button isn't there, right-click the toolbar, choose **Customize…** and drag it in.

## First run
1. Check one small folder.
2. Set up your rules.
3. Tick **Preview only**, click **Run Now**, then **View log**.
4. When the list looks right, untick Preview and run again.

## Rules
Each line reads "when this matches → do this". The buttons at the end of a line:

| Button | Does |
|---|---|
| ↑ ↓ | Move the rule up or down |
| & | Add a condition that must also match |
| ⇉ | Add another action to the rule |
| + | Add a rule below, with the same field and actions |
| − | Remove the rule |

- Separate lines work as "any of these". Use & for "all of these".
- Rules apply from the top down. Once a message is moved or deleted (or hits Stop), later rules leave it alone. After other actions, it goes on to the next rule.
- Pick **All messages** as the field for a rule that matches everything.
- **Open log in Notepad**, **Show log in Explorer** and **Clear log** work on the log file. Clearing can't be undone.
  On Mac and Linux the first two read **Open log** and **Show log in Finder** (or **folder**).

## How it behaves
- **Closing with unsaved changes**, or quitting Thunderbird, asks whether to Save, Discard or
  Cancel.
- **Sort rules by** reorders the rules by destination, condition text or field, using each rule's
  first condition. Save keeps the order. Order matters when a message matches more than one rule.
- **Renaming or moving a folder** in Thunderbird updates the rules and checked folders, including
  folders inside it. A folder moved to Trash or deleted is not followed: it shows as missing until
  you choose another. A folder renamed on the mail server by another program or device may look
  like a deletion and a new folder, so check your rules after doing that.
- **Save** stores everything in the window, folder checks included. Unsaved edits apply to **Run Now** only and are dropped when you close the window.
- **Automatic runs** (new mail, archiving, after sending, periodic) always use the saved settings, including the saved Preview and log options.
- **Checked folders apply to every trigger.** For new mail, check the Inbox. For After Sending, check the Sent folder. For Archiving, check the folder you archive *from*.
- **Apply to** (all, unread, read, recent, old) affects manual and periodic runs. The other triggers act on the message that caused them.
- **A message already in a rule's move destination** is left there. A folder is never copied into itself.
- **Automatic runs with Copy or Forward** act on each message once, so a periodic run doesn't send the same mail again. Run Now has no such limit.
- **Delete** follows your account's normal delete setting, as Thunderbird's own filters do.

## Moving or backing up settings
**Export settings…** saves what is in the window to a file, and **Import settings…** loads one.
Importing fills the window and marks it as unsaved, so you can look it over and then **Save**.
Use this before removing the add-on, because Thunderbird deletes an add-on's settings when it is removed.
The disclaimer acceptance is not exported. Folder choices are tied to the profile they came from:
on another profile, folders that don't exist are dropped and missing move/copy destinations are flagged.

## Disclaimer
Power Filter Now is provided "as is", without warranty of any kind, express or implied. It can move, copy, forward, delete and change the status of email, including automatically and on many messages at once. You are responsible for the folders and rules you choose.

To the fullest extent permitted by law, KATR Software Inc. is not liable for lost, misplaced, deleted or forwarded messages, or for any other loss or damage arising from the use of this software. Back up mail that matters, and try new rules with "Preview only" first.

Use is also subject to the Mozilla Public License 2.0, which includes its own disclaimer of warranty and limitation of liability.

The window asks for acceptance on first use, and nothing runs automatically until it has been accepted. The **Disclaimer** button in **About** shows it again.

## Files it writes (in your Thunderbird profile folder)
- `power-filter.log`: when logging or Preview is on. It contains sender and subject lines.
- `power-filter-history.json`: message IDs already copied or forwarded by automatic runs.

The add-on itself contacts no outside service.

## About
Made by KATR Software Inc., https://www.katr.com. The **About** button in the window shows this and the version.

## If it stops working after a Thunderbird update
It relies on Thunderbird internals, so a major update can break it. Thunderbird also has a setting that blocks add-ons of this kind (`extensions.experiments.suppressed` in the Config Editor). It is off by default.

## Remove
**Add-ons and Themes**, then **Remove**. The two files above stay until you delete them.

## Develop
- Source is in `power-filter/`: plain JavaScript, no dependencies.
- Build the `.xpi` with `python build.py`. It is written to `dist/`.
- Test with `python tests/run.py` (Windows). Read the notes at the top of that file first.

Tested on Thunderbird 162.0 (64-bit, Windows 10) with local folders and a POP3 account. IMAP is
not yet tested. The manifest allows version 162 only (`strict_max_version`), as the add-on catalog
requires for add-ons of this kind. A new Thunderbird version needs a new release.

## License
[Mozilla Public License 2.0](LICENSE). Copyright (c) 2026 KATR Software Inc.

See also the [changelog](CHANGELOG.md) and [privacy policy](PRIVACY.md).
