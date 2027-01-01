# Second Thought

A Firefox add-on that makes you pause before opening distracting sites.

Open a site from your list and a full-screen pause covers it. It asks *"Is this really needed?"* and counts down a few seconds. **Nope, take me back** works right away. **Continue** appears when the countdown ends, and the countdown only runs while you're looking at the tab.

It can also show how often you visited those sites, and for how long, today and this month.

It works on Firefox for Android (142+) and Firefox for desktop (140+).

<p>
  <img src="store/pause-phone-light.png" width="220" alt="Pause screen in light mode: 'Is this really needed?' with a countdown ring and a 'Nope, take me back' button">
  &nbsp;
  <img src="store/pause-usage-phone-dark.png" width="220" alt="Pause screen in dark mode with today's and this month's visits and time shown above the buttons">
  &nbsp;
  <img src="store/settings-phone-dark.png" width="220" alt="Settings page in dark mode: sites, wait time, message and when-to-ask options">
</p>

## Get started

1. Open [Second Thought on addons.mozilla.org](https://addons.mozilla.org/firefox/addon/second-thoughts/) in Firefox, on your phone or computer, and tap **Add to Firefox**. It updates itself after that.
2. Open the settings. On Android: **⋮ menu → Extensions → Second Thought**. On desktop: click the hourglass in the toolbar, or look for it under the puzzle-piece menu.
3. Type a site, like `reddit.com`, or paste a link, and tap **Add**. Firefox asks to let Second Thought work on that site. Tap **Allow**.
4. Open the site. You'll see the pause screen.

The rest is optional, and changes save as you make them.

## Settings

| Setting | What it does |
|---|---|
| **Sites** | A site also covers its subdomains (`old.reddit.com`, `m.reddit.com`). It says **Active** when it's working. Tap ✕ to remove it. |
| **Wait time** | 5, 10, 30 or 60 seconds, or **Custom** for any number up to an hour. |
| **Message** | Pick one of five, or **Write my own…**. |
| **When to ask** | *Every time I open the site*: once you continue, that tab stays unlocked until it leaves the site. *Only if I've been away for N minutes*: no pause if you were on the site recently. |
| **Also ask after Firefox restarts** | On by default. Off: tabs that were already open when Firefox started go straight through. |
| **Also ask when I switch back** | Off by default. On: coming back to a site's tab, from another tab or app or after locking the phone, asks again. In *away* mode it only asks if you were gone longer than your minutes. "Nope" on this pause closes the tab. |
| **Theme** | *Auto* follows your system. *Light* or *Dark* sets both the settings page and the pause screen. |
| **Pause screen size** | *Small*, *Medium*, *Large* (default) or *Huge*. It fits your screen at any size, and adjusts when you rotate your phone. |
| **Your usage** | Visits, time spent, times you turned back and roughly how much time that saved you, for all your sites together. |
| **Show on the pause screen** | Off by default. On: the pause screen shows today's and this month's visits and time. |

## Questions

**Can I skip the wait?** No, that's the point. "Nope, take me back" always works right away, though.

**Why does Firefox ask for permission when I add a site?** Second Thought only gets access to the sites you add, so it never sees the rest of your browsing. Removing a site gives the access back.

**How do I know it's working?** The site says **Active** in the settings. If it says **Needs permission**, tap it and choose Allow. If it says **Not active · tap to fix**, tap it. If it still doesn't turn Active, please [open an issue](https://github.com/heyimdownhere/Second-Thought/issues).

**What about videos and sound?** Anything playing on the page is paused and muted until you tap Continue.

**Does "Nope" go back or close the tab?** It goes back if the tab has a previous page. If you opened the site in a new tab, it closes the tab.

**What counts as a visit?** Tapping Continue. "Nope" counts as turning back. Time only counts after you got in, while the site is on screen, and two windows side by side count once.

**How is "time saved" worked out?** It's the number of times you turned back × your average visit (all the time you've spent ÷ all your visits), so it's an estimate. It shows "—" until your first visit.

**Does it work in private windows?** Yes, if you allow it under **Add-ons and themes → Second Thought → Run in Private Windows**. Nothing from private windows is saved, so they don't count toward your usage.

## Privacy

Second Thought doesn't collect or send anything. There's no account, no tracking and no ads.

It can't see your tabs or your browsing history, and there are no permission warnings when you install it. It only gets access to the sites you add, and gives it back when you remove one.

It saves these things, in Firefox on your device:

- your settings, including your list of sites
- visits, time spent and times turned back: today, this month and in total, for all your sites together
- when you last had each of your sites open, for the *away* option
- when your last few minutes on those sites were, so two windows side by side count once

It never saves the pages you visit, your tabs, or anything from private windows.

## Feedback

Found a bug or have an idea? [Open an issue](https://github.com/heyimdownhere/Second-Thought/issues). There's also [a website](https://heyimdownhere.github.io/Second-Thought/) with the design work.

## License

GPL-3.0 (see [LICENSE](LICENSE); versions up to 2027-01-01 were MIT)
