# VerishiftBot

VerishiftBot is the crawler of [Verishift](https://github.com/spasovskibojan/verishift), a small independent project that tracks how AI companies change their public pricing.

It identifies itself as:

```
VerishiftBot/0.1 (+https://github.com/spasovskibojan/verishift/blob/main/docs/bot.md)
```

## Want us to stop?

[Open an issue](https://github.com/spasovskibojan/verishift/issues/new?title=Stop%20checking%20my%20site) with the address of your site. You don't have to give a reason. We stop checking it within 7 days.

## What it reads

- Public pricing pages, from a list that a person reviews. It doesn't crawl the rest of your site.
- Each page about 4 times a day, plus one extra check when something changed.
- HTML only, up to 2 MB per page. It doesn't run scripts, log in or fill in forms.

## robots.txt

We read your robots.txt and terms before we add a page. If they ask bots to stay out, we stay out.

## What we store

- **The page's HTML**, so we can check that a change was real. It stays private and is never republished.
- **The text that changed**, with the time we saw it. Only this is shown publicly, with a link to your page.

We don't collect personal data from your site.
