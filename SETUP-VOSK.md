# Speech recognition setup

Nothing to install: press **Listen** (`Alt+Shift+T`). The file name is historical. Vosk, Windows Speech and their model downloads are no longer used; only some internal channel names (`onVoskPartial`, ...) remain.

1. **Google Chrome speech recognition** is the default, for the microphone and computer audio. It is free, needs Chrome and the internet, and sends the sound to Google.
2. **Backup speech-to-text** (Settings > AI Models) takes over when Chrome's fails: AssemblyAI, Deepgram, Gladia, Speechmatics, Groq or any OpenAI-compatible server. Each uses your own key.

**Language and names:** Settings > AI Models > Speech. Put one term per line, or `heard = Wanted` to replace a word that is often misheard.

**Nothing leaving your computer:** run a Whisper server with an OpenAI-compatible API on this computer, choose "Groq / any OpenAI-compatible" as the backup service with that server's address, then turn on Settings > App > Local only.

**No sound?** Check the Windows sound output, and Settings > Privacy & security > Microphone. The Transcript tab shows what is being heard and by whom.
