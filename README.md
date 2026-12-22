# Second Thought

A Firefox add-on that makes you pause before opening distracting sites.

Open a site from your list and a calm, full-screen pause screen covers it. It asks *"Is this really needed?"* and counts down a few seconds. **Nope, take me back** works right away. **Continue** only appears once the countdown ends, and the countdown only runs while you're actually looking at the tab.

It can also keep a private tally of your visits and time on those sites, today and this month.

Works on **Firefox for Android** (142+) and **Firefox for desktop** (140+).

<p>
  <img src="store/pause-phone-light.png" width="220" alt="Pause screen in light mode: 'Is this really needed?' with a countdown ring and a 'Nope, take me back' button">
  &nbsp;
  <img src="store/pause-usage-phone-dark.png" width="220" alt="Pause screen in dark mode with today's and this month's visits and time shown above the buttons">
  &nbsp;
  <img src="store/settings-phone-dark.png" width="220" alt="Settings page in dark mode: sites, wait time, message and when-to-ask options">
</p>

**Website:** [heyimdownhere.github.io/Second-Thought/](https://heyimdownhere.github.io/Second-Thought/): an overview with links to the docs and design work.

## Get it

Install it from **[addons.mozilla.org](https://addons.mozilla.org/firefox/addon/second-thoughts/)**:

- **Android:** open that link in Firefox for Android and tap **Add to Firefox**.
- **Desktop:** open the link in Firefox and click **Add to Firefox**.

Updates install automatically.

## Getting started

1. Open the settings. On Android: **⋮ menu → Extensions → Second Thought**. On desktop: click the hourglass in the toolbar (or find it under the puzzle-piece menu).
2. Type a site, like `reddit.com`, and tap **Add**. You can paste a full link too; it's cleaned up for you.
3. Firefox asks to let Second Thought work on that site. Tap **Allow**.
4. Open the site. You'll see the pause screen.

That's it. Everything else is optional, and changes save as you make them.

## Settings

| Setting | What it does |
|---|---|
| **Sites** | Type `reddit.com` (or paste any URL) and tap **Add**. Firefox asks for permission for that one site. A site also covers its subdomains (`old.reddit.com`, `m.reddit.com`). Each site shows **Active** when it's working, or **Needs permission · tap to grant** if you haven't allowed it yet. Tap ✕ to remove a site. |
| **Wait time** | 5 / 10 / 30 / 60 seconds, or tap **Custom** and type any number. |
| **Message** | Pick one of five messages, or choose **Write my own…** and type yours. |
| **When to ask** | *Every time I open the site*: once you continue, that tab stays unlocked until it leaves the site. *Only if I've been away for N minutes*: no pause if you were on the site recently. |
| **Also ask after Firefox restarts** | On (default): a tab Firefox reopens on a listed site asks again. Off: tabs that were already open when Firefox started go straight through. |
| **Also ask when I switch back** | Off (default). On: coming back to a site's tab (from another tab or app, or after locking the phone) asks again. In *away* mode it only asks if you were gone longer than your minutes. "Nope" on this pause closes the tab. |
| **Theme** | *Auto* follows your system's light/dark setting. *Light* or *Dark* forces one for both the settings page and the pause screen. |
| **Pause screen size** | *Small*, *Medium*, *Large* (default) or *Huge*. The pause screen scales to fit your screen at every size, and adjusts when you rotate your phone or resize the window. |
| **Your usage** | For today and this month, across all your sites: visits, time spent, how many times you turned back, and roughly how much time that saved you. A visit counts only when you tap **Continue**; "Nope" counts as turning back. Time counts only while a site's tab is on screen after you got in. |
| **Show on the pause screen** | Off (default). On: the pause screen also shows today's and this month's visits and time, right above the buttons. |

## Good to know

- **Can I skip the wait?** No, that's the point. "Nope, take me back" always works right away, though.
- **Why does Firefox ask for permission when I add a site?** Second Thought only gets access to the sites you add, one at a time, so it never sees the rest of your browsing. Removing a site gives the access back. If you tap "Don't allow", the site shows **Needs permission · tap to grant** in the list.
- **What about videos and sound?** Anything playing on the page is paused and muted until you tap Continue.
- **Does "Nope" go back or close the tab?** If the tab has a previous page, it goes back. If you opened the site in a new tab, it closes the tab.
- **Private windows:** Firefox only runs add-ons in private windows if you allow it (**Add-ons and themes → Second Thought → Run in Private Windows**). The pause screen works there, but nothing from private windows is saved, so it doesn't count toward your usage.
- **How do I know it's working for a site?** Open the settings: the site's row says **Active**. If it says **Needs permission**, tap it and choose Allow. If it says **Not active · tap to fix**, tap it; if it still doesn't turn Active, please [open an issue](https://github.com/heyimdownhere/Second-Thought/issues).
- **What counts as a visit?** Tapping Continue. Tapping "Nope" counts as turning back instead. Time is only counted while the site is on screen after you got in. Two windows side by side count once.
- **How is "time saved" worked out?** Each time you turned back × your average visit length (all the time you've spent ÷ all your visits). It's an estimate, and it shows "—" until you've made your first visit.

## Privacy

Second Thought doesn't collect or send anything. There's no account, no tracking and no ads.

- **No permission warnings at install.** It can't see your tabs or your browsing history. It only gets access to the sites you add, and gives it back when you remove one.
- **What it saves, in Firefox on your device:** your settings (sites, wait time, message, when to ask, theme), your visit and time totals for today and this month (combined across your sites), how many times you turned back, and when you last had each of your sites open (for the "away" option).
- **What it never saves:** the pages you visit, your tabs, or anything from private windows.

## Feedback

Found a bug or have an idea? [Open an issue](https://github.com/heyimdownhere/Second-Thought/issues).

## License

MIT
