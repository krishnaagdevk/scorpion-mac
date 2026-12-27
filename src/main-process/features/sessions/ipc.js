'use strict';

// The Review tab: this session and saved ones, the question bank, and AI help that runs on a button only.
const { buildFollowUpEmailPrompt } = require('../../../services/ai/prompts');
const { compareAnswers } = require('./practice-store');

const MAX_TRANSCRIPT_CHARS = 12000;
const MAX_QA_CHARS = 12000;
const withoutFooter = (text) => String(text || '').replace(/\n+---\n\*Model:[^\n]*\*\s*$/, '');

function sessionText({ transcript, qa }) {
  const lines = transcript.map((l) => `[${l.source === 'mic' ? 'Candidate' : 'Interviewer'}] ${l.text}`).join('\n');
  const answers = qa
    .filter((q) => !['notes', 'insights', 'suggest'].includes(q.source))
    .map((q) => `Q: ${String(q.question).slice(-400)}\nSuggested answer: ${withoutFooter(q.answer).slice(0, 900)}`)
    .join('\n\n');
  return `=== TRANSCRIPT ===\n${lines.slice(-MAX_TRANSCRIPT_CHARS)}\n\n=== QUESTIONS AND SUGGESTED ANSWERS ===\n${answers.slice(-MAX_QA_CHARS)}`;
}

const SESSION_PROMPTS = {
  email: (session) => buildFollowUpEmailPrompt({ contextString: sessionText(session) }),
  plan: (session) => `You are an interview coach. From this session, write a short report:
**What went well** (at most 3 bullets)
**What to improve** (at most 4 bullets, each quoting or naming the moment it is about)
**Study plan** (one line per topic: topic, why, one concrete exercise)
Judge only what the candidate said. If the candidate said little, say so instead of guessing.

Numbers measured by the app: ${JSON.stringify(session.report)}

${sessionText(session)}`,
  cheatsheet: (session) => `Make a one-page cheat sheet of the topics in this session, for revision before the next round. Group by topic. For each: the key idea in one line, the formula, complexity or code idiom to remember, and one common mistake. No introduction.

${sessionText(session)}`
};

const PRACTICE_PROMPTS = {
  ideal: ({ question, background }) => `Write a strong spoken interview answer to this question, in the first person, at most 150 words. Add a short code block only if the question asks for code. Use facts about the candidate only from the background; never invent any. No introduction.

Question: ${question}
${background ? `\nCandidate background:\n${background}` : ''}`,
  score: ({ question, ideal, answer }) => `You are an interviewer. Score the candidate's answer from 1 to 10.
Reply in this form:
**Score: n/10**
**Good:** one or two points
**Missing:** the most important points
**Better opening line:** one sentence
Be direct and fair. The answer may come from speech recognition, so ignore spelling.

Question: ${question}
${ideal ? `\nA good answer, for reference:\n${ideal}\n` : ''}
Candidate's answer:
${answer}`
};

function registerSessionsIpc({ ipcMain, sessionStore, practiceStore, geminiRuntime, getState }) {
  const handle = (channel, run) => ipcMain.handle(channel, async (_event, payload) => {
    try {
      return { success: true, ...(await run(payload ?? {})) };
    } catch (error) {
      console.error(`[${channel}]`, error.message);
      return { success: false, error: error.message };
    }
  });

  handle('sessions-list', () => ({ sessions: sessionStore.list() }));
  handle('sessions-get', ({ id }) => ({ session: sessionStore.get(id) }));
  handle('sessions-delete', ({ id }) => {
    sessionStore.remove(id);
  });
  handle('correct-transcript', ({ source, text, newSource, newText }) => ({
    corrected: sessionStore.correct({
      source, text, newText: String(newText || '').slice(0, 5000), newSource: newSource === 'mic' ? 'mic' : 'system'
    })
  }));

  const cards = () => ({ cards: practiceStore.list() });
  handle('practice-list', cards);
  handle('practice-add', (card) => {
    practiceStore.add(card);
    return cards();
  });
  handle('practice-grade', ({ id, grade }) => {
    practiceStore.grade(id, grade);
    return cards();
  });
  handle('practice-delete', ({ id }) => {
    practiceStore.remove(id);
    return cards();
  });
  handle('practice-compare', ({ answer, ideal }) => compareAnswers(answer, ideal));

  handle('review-with-ai', async ({ kind, sessionId, cardId, answer }) => {
    let prompt;
    let card = null;
    if (Object.hasOwn(SESSION_PROMPTS, kind)) {
      const session = sessionStore.get(sessionId);
      if (!session.transcript.length && !session.qa.length) throw new Error('This session is empty.');
      prompt = SESSION_PROMPTS[kind](session);
    } else if (Object.hasOwn(PRACTICE_PROMPTS, kind)) {
      card = practiceStore.list().find((c) => c.id === cardId);
      if (!card) throw new Error('This question is no longer in the list.');
      if (kind === 'score' && !String(answer || '').trim()) throw new Error('Give an answer first.');
      prompt = PRACTICE_PROMPTS[kind]({
        ...card,
        answer: String(answer || '').slice(0, 6000),
        background: [getState()?.candidateResume, getState()?.projectDetails].filter(Boolean).join('\n\n').slice(0, 5000)
      });
    } else {
      throw new Error('Unknown request.');
    }
    const result = await geminiRuntime.executeWithKeyFailover((service) => {
      if (!service) throw new Error('No AI provider is set up. Choose one in Settings.');
      return service.generateText(prompt);
    });
    const text = String(result?.text || result || '').trim();
    if (!text) throw new Error('The AI returned an empty reply. Try again.');
    if (kind === 'ideal') practiceStore.setIdeal(cardId, text);
    return { text };
  });
}

module.exports = { registerSessionsIpc, sessionText };
