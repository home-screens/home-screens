# Contributing

Thanks for wanting to help. Home Screens is a small project with one maintainer, so a little care up front saves both of us time.

## Before you write code

- **A bug:** open an issue with the bug form first, unless the fix is a few lines.
- **A new feature:** open an issue and wait for a reply before building it. Some ideas fit better as a plugin, and it is no fun to learn that after the work is done.
- **A new module:** most belong in a plugin, which you can ship yourself without waiting on a release. Start from the [plugin template](https://github.com/home-screens/home-screens-plugin-template) and the [plugin guide](https://homescreens.dev/docs/plugin-development).
- **A security problem:** see [SECURITY.md](SECURITY.md). Please do not open a public issue.

## Getting set up

You need Node 22 or newer.

```bash
npm install
npm run dev
```

The editor is at `http://localhost:3000/editor` and the display at `http://localhost:3000/display`. The [development guide](https://homescreens.dev/docs/development) explains how the project is laid out.

## Before you open a pull request

All of these must pass:

```bash
npx tsc --noEmit
npm run lint
npm test
```

If you changed a shell script, also run `npm run test:shell`. If you changed anything to do with dates or times, also run `npm run test:tz`.

A few house rules:

- Keep a pull request to one thing. Two small ones are reviewed faster than one large one.
- Words people see on screen are plain and friendly. Children use the chore chart, so no technical terms.
- New words on screen need an entry in every language under `src/translations/`. Your best attempt is fine; a native reader checks each language before a release.
- A change to how a saved setting is read needs a migration in `src/lib/migrations/`, so existing homes keep working after an update.
- Add or update tests for what you changed.

## What happens next

The maintainer reviews every pull request and may push small fixes to your branch before merging. Reviews can take a week or two.

By contributing you agree that your work is released under the project's [MIT License](LICENSE).
