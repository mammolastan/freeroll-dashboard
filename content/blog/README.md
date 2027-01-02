# Blog posts

Each `.md` file here, except this one, is a post at `/blog/<file name>/`. It goes live when it is on `main` without `draft: true`.

Every post starts with these lines:

```
---
title: What the post is called
released: 2026-12-20
for: League owners
summary: One or two sentences for the list and for shared links.
image: /images/blog/<post>/<picture>.png
draft: true
---
```

- `released` is the day the feature went live. The site shows only the month and year, and sorts by the full date, newest first.
- `image` is optional: the picture in the list and in shared links.
- `draft: true` keeps a post off the live site. You still see it with `npm run dev`.

Pictures go in `public/images/blog/<post>/`. Browsers keep them for a day, so give a changed picture a new name. Take screenshots at double size: they are shown at half their width, and never taller than 500 pixels. Tapping a picture opens it larger. A line in `*italics*` right under a picture is its caption.

Run `npm run test:blog` to check every post.

Screenshots of the league admin area show the whole screen with its menu. To point at one part, shade the rest and put an indigo line around that part and its menu item.
