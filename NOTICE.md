# Notices

## Editor engine

The Bohbo Docs editors are built from the source code of **Collabora Online** and **LibreOffice** (via Collabora's prebuilt engine assets). These are Copyright Collabora Productivity Ltd., The Document Foundation and their contributors. They are licensed under the Mozilla Public License, version 2.0, and other open-source licenses included with their source code.

- Collabora Online source: https://github.com/CollaboraOnline/online (mirror of https://gerrit.collaboraoffice.com/online)
- MPL 2.0: https://mozilla.org/MPL/2.0/

The files in `engine/` build that source code without changes. They only add separate branding files (`engine/branding/`) that the editor page loads. The build recipe follows Collabora's `docker/from-source-gh-action` (MPL 2.0).

"Collabora", "Collabora Online", "LibreOffice" and their logos are trademarks of their owners. Bohbo Docs is not affiliated with or endorsed by them, and it does not use those names or logos as its product name.

The editor's own "About" dialog keeps its original credits and license information.

## Bohbo Docs app

The code in `app/`, the Bohbo Docs name and the Bohbo logo belong to Bohbo LLC.
