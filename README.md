# ghostink

![Tests](https://github.com/Nathani21/ghostink/actions/workflows/tests.yml/badge.svg)

Seal a message with a password, right in your browser. Only someone with the password can read it.

**Try it: [ghostink-nathani.vercel.app](https://ghostink-nathani.vercel.app)**

Want to see it open something? Go to **Open**, paste this sealed message, and use the password `correct horse battery staple`:

```
R0kBAQAJJ8B3gNRF1p5SEBE4_UJEqpQ4mKmqqe8UYRv7BKMXdGs2eukaxAA0NAl593aWeM1SjfvfJqTTHkQXU_3jerndNOYAd_jLktTFiP7IHVuJCaGLob_gVzvz4pN-xzc
```

![ghostink after sealing a message](docs/screenshot.png)

## Your data

Everything happens in your browser. Your message and password are never sent anywhere or saved: there is no server code and no database, and the site's Content-Security-Policy only lets the page talk to itself. The only thing ghostink keeps is a Light or Dark choice, in your own browser's storage.

The encryption is real (AES-256-GCM via the browser's Web Crypto), but this is a learning project that hasn't been audited. Don't trust it with anything that would hurt you if it leaked.

Hiding a message in a photo or in text hides it from people, not from tools: statistics can show that a photo's lowest bits were changed, and apps that show invisible characters reveal hidden text. What's hidden is still encrypted.

## Features

- **Seal:** type a message and a password (twice, so a typo doesn't lock you out) and get a block of text you can send anywhere
- **Open:** paste a sealed message and the password to read it
- A wrong password and a changed message give the same error, so neither gives the other away
- A hint for short passwords, Show/Hide for password fields, and Copy buttons
- Light and dark mode: **Auto** follows your system, or pick **Light** or **Dark** (remembered in this browser only). Works on phones, keyboard friendly, links to each tab (`#seal`, `#open`, `#lab`)
- **Share link:** a link that opens ghostink with the sealed message filled in. The message sits after the `#`, which browsers never send to a server, and the password is never in it
- **QR code:** a QR code of the share link. Scan it with a phone camera to open ghostink with the message filled in, or download it as a PNG
- **Hide in a photo:** hide the sealed message in any photo. ghostink saves a PNG copy in which each colour changes by at most 1 out of 255, which nobody can see. Photos over 2,048 pixels on the long side are scaled down first, and transparent areas become white. **Open from a photo** finds the message again. Send the PNG as a file: chat apps that compress photos erase the hidden message
- **Ghost QR:** a QR code that opens an ordinary link of your choice when scanned, with the sealed message hidden in its pixels. Open from a photo finds it. Downloads have plain names (`photo.png`, `qr-code.png`)
- **Cipher Lab:** the Caesar, Reverse and Base64 ciphers from ghostink's first version, encoding and decoding as you type. **Crack it** tries all 26 Caesar shifts without knowing the key and ranks them by how English the letters look, so you can watch a "secret" fall in an instant. Reverse and Base64 have no key at all
- **Hide in text:** hide the sealed message as invisible characters after the first word of any ordinary text. The text looks exactly the same; paste it into **Open** to read the message. Some apps remove invisible characters or count them toward a length limit, so check once after sending

## How it works

1. Your password is turned into a 256-bit key with **PBKDF2-SHA256, 600,000 rounds** ([OWASP's recommendation](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)) and a random 16-byte salt. The rounds make guessing passwords slow.
2. The message is encrypted with **AES-256-GCM** and a random 12-byte nonce. GCM also detects any change to the sealed message.
3. Everything is packed into one block and written as Base64url text (safe in links, chats and QR codes):

| Bytes | What |
|---|---|
| 2 | `GI` (marks a ghostink message) |
| 1 | Format version (1) |
| 1 | Key method (1 = PBKDF2-SHA256) |
| 4 | Rounds (600,000 on this site) |
| 16 | Salt |
| 12 | Nonce |
| rest | Encrypted message + 16-byte check tag |

The first 36 bytes are also checked by GCM, so changing the version, rounds or salt makes opening fail too.

The rounds are stored in each message rather than assumed, so a later version can raise them and older messages still open. With the site's 600,000 rounds, every sealed message starts with `R0kBAQAJJ8`: that's `GI`, version 1, PBKDF2 and 600,000 written in Base64.

The format is pinned by a test, and cross-checked with Python's `cryptography` library, which opens ghostink messages and produces the same bytes.

### Hiding in a photo

The sealed message's bytes, with their length first, go into the lowest bit of each red, green and blue value, starting at the top-left pixel. ghostink writes the PNG itself and reads it back byte by byte, never through a canvas, because some browsers add tiny random changes to canvas pixels, which would erase the message.

### Ghost QR

ghostink draws the QR code for your link itself, 8 pixels per square (more if the message needs room), then hides the sealed message in those pixels the same way as in a photo. Each colour moves by at most 1, so phone cameras read the code exactly as before.

### Hiding in text

Each bit of the sealed message, with its length first, becomes one of two characters that draw nothing: ZERO WIDTH NON-JOINER (U+200C) for 0 and ZERO WIDTH JOINER (U+200D) for 1. Persian, Indic scripts and emoji need both, so apps have good reason to keep them. They go right after the first word, 8 per byte, so a short message adds several hundred invisible characters (at most 32,768). Open looks for the longest run of them in whatever you paste, so the text can be quoted or forwarded inside a longer message.

### Cracking Caesar

Caesar has only 26 possible shifts, so the Lab undoes all of them and scores each result by comparing its letter counts with how often each letter appears in English (a chi-squared test: E is about 12.7% of English letters, Z under 0.1%). The most English-looking result is usually the message once there are 20 or more letters; with fewer, the Lab says the ranking may be wrong.

## Run it locally

Requires Node 26.

```
npm install
npm run dev
```

## Tests

```
npm test
```

370 tests cover the encryption (round trips, every single-byte change, every truncation, wrong passwords, broken characters), the classic ciphers and cracking Caesar, hiding in photos, ghost QR codes and text, PNG files, QR codes, share links, the theme switch, and the form checks. CI runs them, plus a type-check and build, on every pull request.

## Roadmap

- A decoy password that opens a harmless message instead of the real one

## Credits

ghostink started as a Python desktop app (Caesar, Reverse and Base64 with QR export), built to learn GitHub, testing and releases. That version is at tag [v1.1](https://github.com/Nathani21/ghostink/tree/v1.1).

## License

MIT. See [LICENSE](LICENSE).