## Desktop: a rewritten lock file no longer blocks updates (desktop-lockfile)

On the owner's Mac, `npm install` rewrote `desktop/package-lock.json`, and git then refused to switch
branches over it ("local changes would be overwritten"). The same change would have made the in-app
updater report "edited files" and refuse every update.

- `desktop/install.sh` runs `npm ci` (which never rewrites the lock); if that npm cannot, `npm install`
  and the lock file is put back.
- `desktop/updater.js` treats the lock file as generated: a change to it alone is not an edit, and it is
  restored before an update or a go-back. Any other edited file still blocks, and is named in the message.
- `desktop/test/updater-test.js` holds it (29).
