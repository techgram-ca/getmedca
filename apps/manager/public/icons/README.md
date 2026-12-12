# GetMed Manager app icons

Placeholders. These are the neutral GetMed mark, not a Manager-specific
design — unlike the Admin and Driver sets, no artwork with a "MANAGER" label
has been supplied yet. Replace them at these exact names and sizes and
nothing else needs to change:

| file | what it is for |
| --- | --- |
| `icon-192.png` | the manifest's `any` icon, and the image on a notification |
| `icon-512.png` | the manifest's `any` icon at install size |
| `icon-maskable-512.png` | the manifest's `maskable` icon, inset to 70% on white |
| `apple-touch-icon.png` | 180×180, what iOS puts on the Home Screen |

The maskable one must stay a separate, inset file: Android crops an
installed icon to the launcher's own shape, and a full-bleed wordmark loses
its ends.
