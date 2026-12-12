# Security

## Reporting a problem

Please do not open a public issue for a security problem.

Report it privately on GitHub: open the [Security tab](https://github.com/home-screens/home-screens/security/advisories/new) and choose **Report a vulnerability**. Only the maintainer sees the report.

It helps to include:

- what you did, step by step
- what happened, and what you expected instead
- the Home Screens version (Settings > Updates) and how it is installed (Raspberry Pi or Docker)

You should hear back within a week. Once a fix is released you are welcome to be named in the release notes, or not, as you prefer.

## Which versions get fixes

Only the newest release. Home Screens updates itself in place, so the fix for a problem is a new release and not a patch to an old one.

## What Home Screens is built to withstand

Home Screens is made to run inside a home network. It has a password, a separate pass for each wall display, and a list of allowed networks, and those are meant to hold against anyone else on that network.

It is not made to be put straight on the public internet. If you want to reach it from outside your home, use a VPN or a private tunnel. The [networking guide](https://homescreens.dev/docs/networking) has the details.
