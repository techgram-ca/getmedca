# GetMed Driver app icons

Used by the installed PWA, by its push notifications, and as the favicon.
Replace them at these same names and sizes to change the installed icon;
nothing reads them by any other path.

| file | what it is for |
| --- | --- |
| `icon-192.png` | the manifest's `any` icon, and the image on a notification |
| `icon-512.png` | the manifest's `any` icon at install size |
| `icon-maskable-512.png` | the manifest's `maskable` icon |
| `apple-touch-icon.png` | 180×180, what iOS puts on the Home Screen |

The maskable one is a separate file on purpose. Android crops an installed
icon to whatever shape the launcher uses — a circle in the worst case — and
this artwork runs the full width of the square, so cropping the `any` icon
takes the ends off the wordmark and most of "DRIVER" with it. The maskable
file is the same artwork inset to 70% on its own white, which keeps all of it
inside the safe area whatever shape is applied.

iOS applies its own rounding and does not want transparency, which is why
`apple-touch-icon.png` is flattened onto white rather than being the 512 at
a smaller size.
