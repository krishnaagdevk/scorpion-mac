// ============================================================================
// ANSWERS TAB (classic script inside the main window's page)
// ============================================================================

let allItems = [];
let deletedStack = [];
let activeFilter = 'all';
let searchQuery = '';
let isAlwaysOnTop = false;

// DOM Elements
const qaFeed = document.getElementById('qa-feed');
const emptyState = document.getElementById('empty-state');
const searchInput = document.getElementById('search-input');
const searchClearBtn = document.getElementById('search-clear-btn');
const filterPills = document.querySelectorAll('.qa-container .filter-pill');
const countAll = document.getElementById('count-all');
const countCode = document.getElementById('count-code');
const countVoice = document.getElementById('count-voice');
const statsSummary = document.getElementById('stats-summary');
const pinBtn = document.getElementById('pin-btn');
const redoBtn = document.getElementById('redo-btn');
const exportBtn = document.getElementById('export-btn');
const clearBtn = document.getElementById('qa-clear-btn');
const viewModeBtn = document.getElementById('view-mode-btn');
let isFlashcardMode = true;
const translatedCodeCache = new Map();

const recallToast = document.getElementById('recall-toast');
const recallToastMsg = document.getElementById('recall-toast-msg');
const recallToastBtn = document.getElementById('recall-toast-btn');

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractQuestionTitle(rawQuestion, answerText) {
  // 1. Check if AI explicitly identified and extracted the question under **🎯 Question:** or 🎯 Question:
  if (answerText) {
    const aiQMatch = answerText.match(/(?:\*{0,2}🎯\s*Question:\*{0,2}|🎯\s*Question:?)\s*([^\n\r]+)/i);
    if (aiQMatch && aiQMatch[1] && aiQMatch[1].trim().length > 3) {
      return aiQMatch[1].trim();
    }
  }

  const str = String(rawQuestion || '').trim();
  if (!str) return 'Interview Question';

  if (/^screen solution analysis$/i.test(str)) {
    return 'Screen Problem Analysis (Code / OA)';
  }

  // 2. If multi-line transcript context, find the primary interviewer question line
  const lines = str.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let targetText = str;
  if (lines.length > 1) {
    const interviewerLine = lines.slice().reverse().find(l => /Interviewer|Host/i.test(l));
    if (interviewerLine) {
      targetText = interviewerLine;
    } else {
      const qLine = lines.slice().reverse().find(l => /\?$/.test(l));
      if (qLine) {
        targetText = qLine;
      }
    }
  }

  // 3. Remove speech-to-text speaker prefixes
  let cleaned = targetText
    .replace(/^\[(?:Speaker|Host|Interviewer)\s*\d*\]:?\s*/i, '')
    .replace(/^(?:Interviewer|Host|Candidate):\s*/i, '')
    .replace(/^Transcript:\s*/i, '')
    .trim();

  // 4. Strip conversational speech filler
  cleaned = cleaned.replace(/^(?:um+|uh+|so+|like+|yeah+|ok+|okay+|well+|hey+|hi+|hello)\s*,?\s*/i, '');
  cleaned = cleaned.replace(/^(?:can you|could you|please|tell me|explain to me|i wanted to ask|i want to know|let's talk about)\s*,?\s*/i, '');

  if (cleaned.length > 0) {
    cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    if (/^(?:how|what|why|where|when|which|who|can|could|would|should|is|are|do|does)\b/i.test(cleaned) && !/[?.!]$/.test(cleaned)) {
      cleaned += '?';
    }
    if (cleaned.length > 130) {
      return cleaned.slice(0, 127) + '...';
    }
    return cleaned;
  }

  return str.length > 130 ? str.slice(0, 127) + '...' : str;
}

function formatAnswerContent(text, status = 'completed', options = {}) {
  if (window.QaAnswerFormatter?.formatAnswerContent) {
    return window.QaAnswerFormatter.formatAnswerContent(text, status, options);
  }
  return escapeHtml(text || '');
}

function detectQuestionType(question = '', answer = '') {
  const combined = (String(question || '') + ' ' + String(answer || '')).toLowerCase();
  if (/```|def\s+[a-z0-9_]+\s*\(|function\s+[a-z0-9_]+\s*\(|class\s+[a-z0-9_]+|\bleetcode\b|\balgorithm\b|\bhashmap\b|\bbinary tree\b|\bdynamic programming\b|\btime complexity\b|\bspace complexity\b|time:\s*o|space:\s*o/i.test(combined)) {
    return { type: 'technical', label: 'Technical / Coding', pillClass: 'tech' };
  }
  if (/tell me about a time|describe a situation|conflict|leadership|failure|challenge|disagreement|teamwork|strength|weakness|tell me about yourself|star method/i.test(combined)) {
    return { type: 'behavioral', label: 'Behavioral (STAR)', pillClass: 'behavioral' };
  }
  if (/system design|scalability|microservice|load balancer|database sharding|\bcache\b|\bcdn\b|\bkafka\b|\barchitecture\b|throughput|latency|high availability/i.test(combined)) {
    return { type: 'system-design', label: 'System Design', pillClass: 'sysdesign' };
  }
  return { type: 'concept', label: 'Core Concept', pillClass: 'concept' };
}

// Notes and insights are for reading, not for saying out loud.
function formatOptions(item) {
  return { itemId: item.id, spoken: !['notes', 'insights'].includes(item.source) };
}

function answerStatus(item) {
  if (item.status === 'evaluating' || !item.answer) {
    return { label: '⚡ Streaming Live', class: 'evaluating' };
  }
  const ans = String(item.answer || '');
  if (ans.startsWith('Error:')) return { label: 'Failed', class: 'medium' };
  return { label: '✓ Ready', class: 'completed' };
}

function renderCard(item, index) {
  const card = document.createElement('article');
  card.className = 'qa-card';
  card.id = `qa-card-${item.id}`;
  card.dataset.id = item.id;
  card.dataset.hasCode = item.hasCode ? 'true' : 'false';
  card.dataset.source = item.source || 'voice';

  const dateObj = item.timestamp ? new Date(item.timestamp) : new Date();
  const timeStr = dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const isCode = item.hasCode || /```/.test(item.answer || '');
  const tagClass = isCode ? 'code' : (item.source === 'screen' ? 'screen' : 'voice');
  const toolLabel = { suggest: 'Suggestion', notes: 'Notes', insights: 'Insights' }[item.source];
  const tagLabel = toolLabel || (isCode ? 'Code / OA' : (item.source === 'screen' ? 'Screen OCR' : 'Live Audio'));

  const qType = detectQuestionType(item.question, item.answer);
  const status = answerStatus(item);

  const isEvaluating = item.status === 'evaluating' || !item.answer;
  const statusClass = isEvaluating ? 'evaluating' : 'completed';
  const statusLabel = isEvaluating ? '⚡ Generating Answer...' : '✓ Solution Ready';

  const extractedQuestion = extractQuestionTitle(item.question, item.answer);
  const hasRawContext = item.question && item.question.trim() !== extractedQuestion.trim();

  card.innerHTML = `
    <header class="qa-card-header">
      <div class="card-meta-left">
        <span class="card-num">#${allItems.length - index}</span>
        <span class="card-tag ${tagClass}">${tagLabel}</span>
        <span class="card-type-badge ${qType.pillClass}">${qType.label}</span>
        <span class="card-confidence-badge ${status.class}">${status.label}</span>
        <span class="card-time">${timeStr}</span>
      </div>
      <div class="card-actions">
        <button class="action-pill-btn delete-card-btn" data-id="${item.id}" data-tooltip="Remove question (can recall anytime)">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
        </button>
      </div>
    </header>

    <div class="identified-question-card">
      <div class="question-header-row">
        <div class="question-identification-label">
          <span class="pulse-dot"></span>
          <span>Question</span>
        </div>
        <div class="question-header-actions">
          ${hasRawContext ? `<button class="raw-transcript-toggle" data-target="raw-q-${item.id}">View Raw Transcript</button>` : ''}
          <button type="button" class="mini-copy-btn copy-question-btn" data-id="${item.id}" data-tooltip="Copy question" aria-label="Copy question">
            <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
            <span>Copy</span>
          </button>
        </div>
      </div>
      <div class="identified-question-title" id="question-text-${item.id}">
        ${escapeHtml(extractedQuestion)}
      </div>
      ${hasRawContext ? `<div class="raw-transcript-body hidden" id="raw-q-${item.id}">${escapeHtml(item.question)}</div>` : ''}
    </div>

    <div class="teleprompter-answer-container">
      <div class="answer-header-row">
        <div class="answer-badge-title">
          <span>AI response</span>
          <span class="ai-sparkle-icon" aria-hidden="true">✦</span>
        </div>
        <!-- data-live: ../assistant/renderer/features/live/live-tools.js -->
        <button type="button" class="mini-copy-btn" data-live="copy" data-tooltip="Copy only the sentence to say">Copy Say this</button>
        <button type="button" class="mini-copy-btn" data-live="practice" data-tooltip="Add the question to the Review tab">Practice</button>
        <button type="button" class="mini-copy-btn copy-answer-btn" data-id="${item.id}" data-tooltip="Copy answer" aria-label="Copy answer">
          <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
          <span>Copy</span>
        </button>
      </div>
      <div class="answer-content-body" id="answer-content-${item.id}">
        ${formatAnswerContent(item.answer, item.status, formatOptions(item))}
      </div>
    </div>
  `;

  return card;
}

function updateCounts() {
  const total = allItems.length;
  const codeCount = allItems.filter(i => i.hasCode || /```/.test(i.answer || '')).length;
  const voiceCount = allItems.filter(i => i.source === 'voice' || i.source === 'manual' || !i.source).length;

  if (countAll) countAll.textContent = total;
  if (countCode) countCode.textContent = codeCount;
  if (countVoice) countVoice.textContent = voiceCount;
  if (statsSummary) statsSummary.textContent = `${total} Q&A pairs recorded`;
}

function applyFilters() {
  const query = searchQuery.trim().toLowerCase();
  let visibleCount = 0;

  const cards = qaFeed.querySelectorAll('.qa-card');
  cards.forEach(card => {
    const id = card.dataset.id;
    const item = allItems.find(i => String(i.id) === String(id));
    if (!item) return;

    const matchesFilter =
      activeFilter === 'all' ||
      (activeFilter === 'code' && (item.hasCode || /```/.test(item.answer || ''))) ||
      (activeFilter === 'voice' && (item.source === 'voice' || item.source === 'manual' || !item.source));

    const matchesSearch =
      !query ||
      (item.question && item.question.toLowerCase().includes(query)) ||
      (item.answer && item.answer.toLowerCase().includes(query));

    if (matchesFilter && matchesSearch) {
      card.style.display = 'block';
      visibleCount += 1;
    } else {
      card.style.display = 'none';
    }
  });

  if (emptyState) {
    if (allItems.length === 0) {
      emptyState.style.display = 'flex';
      emptyState.querySelector('h3').textContent = 'No Questions Answered Yet';
      emptyState.querySelector('p').textContent = 'When the interviewer speaks or you trigger Ask AI, complete questions and code solutions will automatically populate here.';
    } else if (visibleCount === 0) {
      emptyState.style.display = 'flex';
      emptyState.querySelector('h3').textContent = 'No Matches Found';
      emptyState.querySelector('p').textContent = `No Q&A pairs matched your search "${searchQuery}".`;
    } else {
      emptyState.style.display = 'none';
    }
  }
}

function renderAllItems() {
  qaFeed.querySelectorAll('.qa-card').forEach(c => c.remove());

  allItems.forEach((item, index) => {
    const card = renderCard(item, index);
    qaFeed.appendChild(card);
  });

  updateCounts();
  applyFilters();
}

function updateRedoButtonState() {
  if (!redoBtn) return;
  if (deletedStack.length > 0) {
    redoBtn.classList.remove('hidden');
    redoBtn.setAttribute('data-tooltip', `Recall Removed Questions (${deletedStack.length} in buffer)`);
    redoBtn.removeAttribute('title');
  } else {
    redoBtn.classList.add('hidden');
  }
}

let toastTimeout = null;
function showRecallToast(message) {
  if (!recallToast || !recallToastMsg) return;
  recallToastMsg.textContent = message;
  recallToast.classList.remove('hidden');
  if (toastTimeout) clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    hideRecallToast();
  }, 7000);
}

function hideRecallToast() {
  if (recallToast) recallToast.classList.add('hidden');
  if (toastTimeout) {
    clearTimeout(toastTimeout);
    toastTimeout = null;
  }
}

async function performRecall() {
  if (deletedStack.length === 0) return;
  const itemsToRestore = deletedStack.pop();
  if (Array.isArray(itemsToRestore) && itemsToRestore.length > 0) {
    const existingIds = new Set(allItems.map(i => String(i.id)));
    for (const it of itemsToRestore) {
      if (!existingIds.has(String(it.id))) {
        allItems.unshift(it);
        existingIds.add(String(it.id));
      }
    }
    renderAllItems();
    updateRedoButtonState();
    hideRecallToast();
    await window.qaApi?.restoreQaItems?.(itemsToRestore);
  }
}

function exportSessionAsMarkdown() {
  if (!allItems || allItems.length === 0) {
    showRecallToast('No Q&A pairs to export yet');
    return;
  }

  const dateStr = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
  const timeStr = new Date().toLocaleTimeString('en-US');

  let md = `# Session Q&A Report\n\n`;
  md += `**Date:** ${dateStr} at ${timeStr}  \n`;
  md += `**Total Questions Answered:** ${allItems.length}  \n`;
  md += `**AI Engine:** Antigravity CLI  \n\n`;
  md += `---\n\n`;

  allItems.forEach((item, idx) => {
    const qTitle = extractQuestionTitle(item.question, item.answer);
    const qType = detectQuestionType(item.question, item.answer);
    const time = item.timestamp ? new Date(item.timestamp).toLocaleTimeString() : '';

    md += `## Question ${idx + 1}: ${qTitle}\n\n`;
    md += `- **Type:** ${qType.label}\n`;
    if (time) md += `- **Time:** ${time}\n`;
    md += `- **Source:** ${item.source === 'screen' ? 'Screen OCR / Problem Statement' : 'Interviewer Audio'}\n\n`;

    if (item.question && item.question.trim() !== qTitle.trim()) {
      md += `### Raw Context / Transcript\n> ${item.question.trim().replace(/\n/g, '\n> ')}\n\n`;
    }

    md += `### AI Teleprompter Solution\n\n`;
    md += `${item.answer ? item.answer.trim() : '_No answer recorded_'}\n\n`;
    md += `---\n\n`;
  });

  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const fileName = `interview-session-${new Date().toISOString().slice(0, 10)}.md`;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  showRecallToast(`Exported ${allItems.length} Q&A items to ${fileName}`);
}

function toggleViewMode() {
  isFlashcardMode = !isFlashcardMode;
  if (qaFeed) {
    qaFeed.classList.toggle('flashcard-mode', isFlashcardMode);
  }
  if (viewModeBtn) {
    viewModeBtn.classList.toggle('active', isFlashcardMode);
    viewModeBtn.textContent = isFlashcardMode ? '📋 Full Teleprompter' : '⚡ Flashcard Mode';
    viewModeBtn.setAttribute('data-tooltip', isFlashcardMode
      ? 'Currently in Flashcard Mode (High-speed glance reading). Click for Full Teleprompter.'
      : 'Switch to Quick-Glance Flashcard Mode (Prominent spoken answer & top highlights)');
  }
}

// Event Listeners
function setupListeners() {
  if (viewModeBtn) {
    viewModeBtn.addEventListener('click', () => {
      toggleViewMode();
    });
  }

  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      exportSessionAsMarkdown();
    });
  }

  if (pinBtn) {
    pinBtn.addEventListener('click', () => {
      isAlwaysOnTop = !isAlwaysOnTop;
      pinBtn.classList.toggle('active', isAlwaysOnTop);
      pinBtn.setAttribute('aria-pressed', isAlwaysOnTop ? 'true' : 'false');
      window.qaApi?.toggleAlwaysOnTop?.(isAlwaysOnTop);
    });
  }

  if (redoBtn) {
    redoBtn.addEventListener('click', () => {
      performRecall();
    });
  }

  if (recallToastBtn) {
    recallToastBtn.addEventListener('click', () => {
      performRecall();
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      // No confirmation prompt! Immediate removal with instant redo/recall buffer
      if (allItems.length > 0) {
        deletedStack.push([...allItems]);
        allItems = [];
        renderAllItems();
        updateRedoButtonState();
        showRecallToast('Cleared all questions');
        await window.qaApi?.clearQaHistory?.();
      }
    });
  }

  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      if (searchClearBtn) {
        searchClearBtn.classList.toggle('hidden', !searchQuery);
      }
      applyFilters();
    });
  }

  if (searchClearBtn) {
    searchClearBtn.addEventListener('click', () => {
      searchInput.value = '';
      searchQuery = '';
      searchClearBtn.classList.add('hidden');
      applyFilters();
      searchInput.focus();
    });
  }

  filterPills.forEach(pill => {
    pill.addEventListener('click', () => {
      if (pill.id === 'view-mode-btn') return;
      filterPills.forEach(p => {
        if (p.id !== 'view-mode-btn') p.classList.remove('active');
      });
      pill.classList.add('active');
      activeFilter = pill.dataset.filter || 'all';
      applyFilters();
    });
  });

  // Delegate copy button clicks, delete card clicks, & raw transcript toggle
  qaFeed.addEventListener('click', async (e) => {
    const deleteCardBtn = e.target.closest('.delete-card-btn');
    if (deleteCardBtn) {
      const id = deleteCardBtn.dataset.id;
      const targetIdx = allItems.findIndex(i => String(i.id) === String(id));
      if (targetIdx >= 0) {
        const [removedItem] = allItems.splice(targetIdx, 1);
        deletedStack.push([removedItem]);
        renderAllItems();
        updateRedoButtonState();
        const shortQ = (removedItem.question || 'Question').slice(0, 30);
        showRecallToast(`Removed "${shortQ}..."`);
        window.qaApi?.deleteQaItem?.(id);
      }
      return;
    }

    const rawToggleBtn = e.target.closest('.raw-transcript-toggle');
    if (rawToggleBtn) {
      const targetId = rawToggleBtn.dataset.target;
      const rawBody = document.getElementById(targetId);
      if (rawBody) {
        rawBody.classList.toggle('hidden');
        rawToggleBtn.textContent = rawBody.classList.contains('hidden') ? 'View Raw Transcript' : 'Hide Raw Transcript';
      }
      return;
    }

    const copyCodeBtn = e.target.closest('.copy-code-btn');
    if (copyCodeBtn) {
      const code = decodeURIComponent(copyCodeBtn.dataset.code || '');
      try {
        await writeTextToClipboard(code);
        showQaCopyFeedback(copyCodeBtn, 'Copied', 'Copy');
      } catch (err) {
        console.error('Clipboard copy failed:', err);
        showRecallToast('Copy failed');
      }
      return;
    }

    const translateBtn = e.target.closest('.translate-lang-pill');
    if (translateBtn) {
      const targetLang = translateBtn.dataset.targetLang || '';
      const targetLangId = translateBtn.dataset.langId || '';
      const itemId = translateBtn.dataset.itemId || '';
      const blockIndex = translateBtn.dataset.blockIndex || '0';
      const codeBlock = translateBtn.closest('.qa-code-block');
      if (!codeBlock || !targetLang || translateBtn.disabled) return;

      const originalLang = codeBlock.dataset.originalLang || 'code';
      const originalCode = decodeURIComponent(codeBlock.dataset.originalCode || '');
      const codeEl = codeBlock.querySelector('.code-content code');
      const langPill = codeBlock.querySelector('.code-lang-pill');
      const copyBtn = codeBlock.querySelector('.copy-code-btn');
      const normalizedOrigId = window.QaAnswerFormatter?.normalizeCodeLanguage?.(originalLang) || originalLang.toLowerCase();

      const applyTranslatedSnippet = (langLabel, translatedCode) => {
        if (codeEl) codeEl.textContent = translatedCode;
        if (langPill) langPill.textContent = String(langLabel || targetLang).toUpperCase();
        if (copyBtn) copyBtn.dataset.code = encodeURIComponent(translatedCode);
        codeBlock.querySelectorAll('.translate-lang-pill').forEach((pill) => {
          pill.classList.toggle('active', pill === translateBtn);
        });
      };

      if (targetLangId === normalizedOrigId && originalCode) {
        applyTranslatedSnippet(originalLang, originalCode);
        return;
      }

      const cacheKey = `${itemId}:${blockIndex}:${targetLangId}`;
      if (translatedCodeCache.has(cacheKey)) {
        const cached = translatedCodeCache.get(cacheKey);
        applyTranslatedSnippet(cached.lang, cached.code);
        return;
      }

      if (!window.qaApi?.translateCodeSnippet) return;
      const item = allItems.find((i) => String(i.id) === String(itemId));
      const originalLabel = translateBtn.textContent;
      translateBtn.disabled = true;
      translateBtn.textContent = '...';
      try {
        const res = await window.qaApi.translateCodeSnippet({
          code: originalCode,
          sourceLanguage: originalLang,
          targetLanguage: targetLang,
          questionContext: item ? extractQuestionTitle(item.question, item.answer) : ''
        });
        if (res?.success && res.code) {
          translatedCodeCache.set(cacheKey, { lang: res.lang || targetLang, code: res.code });
          applyTranslatedSnippet(res.lang || targetLang, res.code);
        } else {
          showRecallToast(res?.error || 'Could not translate code snippet');
        }
      } catch (err) {
        showRecallToast(err?.message || 'Code translation failed');
      } finally {
        translateBtn.disabled = false;
        translateBtn.textContent = originalLabel;
      }
      return;
    }

    const chipBtn = e.target.closest('.question-chip');
    if (chipBtn) {
      const qText = decodeURIComponent(chipBtn.dataset.question || '').trim();
      if (!qText) return;
      const card = chipBtn.closest('.qa-card');
      const cardItem = card ? allItems.find((i) => String(i.id) === String(card.dataset.id)) : null;

      if (chipBtn.classList.contains('followup') && window.qaApi?.askFollowUpQuestion) {
        const originalText = chipBtn.textContent;
        chipBtn.disabled = true;
        chipBtn.classList.add('loading');
        try {
          await window.qaApi.askFollowUpQuestion({
            question: qText,
            parentQuestion: cardItem?.question || '',
            parentAnswer: cardItem?.answer || ''
          });
        } catch (err) {
          showRecallToast(err?.message || 'Follow-up request failed');
        } finally {
          chipBtn.disabled = false;
          chipBtn.classList.remove('loading');
          chipBtn.textContent = originalText;
        }
        return;
      }

      try {
        await writeTextToClipboard(qText);
        const orig = chipBtn.textContent;
        chipBtn.classList.add('copied');
        chipBtn.textContent = `✓ ${orig}`;
        setTimeout(() => {
          chipBtn.classList.remove('copied');
          chipBtn.textContent = orig;
        }, 1200);
      } catch (_) {}
      return;
    }

    const copyQuestionBtn = e.target.closest('.copy-question-btn');
    if (copyQuestionBtn) {
      const id = copyQuestionBtn.dataset.id;
      const item = allItems.find(i => String(i.id) === String(id));
      const qEl = document.getElementById(`question-text-${id}`);
      const questionText = String(
        (item ? extractQuestionTitle(item.question, item.answer) : '') ||
        qEl?.innerText ||
        ''
      ).trim();
      if (questionText) {
        try {
          await writeTextToClipboard(questionText);
          showQaCopyFeedback(copyQuestionBtn, 'Copied', 'Copy');
        } catch (err) {
          console.error('Clipboard copy failed:', err);
          showRecallToast('Copy failed');
        }
      }
      return;
    }

    const copyAnswerBtn = e.target.closest('.copy-answer-btn');
    if (copyAnswerBtn) {
      const id = copyAnswerBtn.dataset.id;
      const item = allItems.find(i => String(i.id) === String(id));
      const answerEl = document.getElementById(`answer-content-${id}`);
      const rawAnswer = String(item?.answer || answerEl?.innerText || '').trim();
      const answerText = cleanAnswerForCopy(rawAnswer);
      if (answerText) {
        try {
          await writeTextToClipboard(answerText);
          showQaCopyFeedback(copyAnswerBtn, 'Copied', 'Copy');
        } catch (err) {
          console.error('Clipboard copy failed:', err);
          showRecallToast('Copy failed');
        }
      }
    }
  });

  // Listen for real-time IPC updates from main process
  if (window.qaApi) {
    window.qaApi.onQaItemAdded((item) => {
      const existingIdx = allItems.findIndex(i => String(i.id) === String(item.id));
      if (existingIdx >= 0) {
        allItems[existingIdx] = { ...allItems[existingIdx], ...item };
        const oldCard = document.getElementById(`qa-card-${item.id}`);
        if (oldCard) {
          const newCard = renderCard(allItems[existingIdx], existingIdx);
          qaFeed.replaceChild(newCard, oldCard);
        }
      } else {
        allItems.unshift(item);
        const card = renderCard(item, 0);
        card.classList.add('live-active');
        qaFeed.prepend(card);
      }
      updateCounts();
      applyFilters();
      // Scroll to top for newest live answer
      qaFeed.scrollTop = 0;
    });

    window.qaApi.onQaAnswerChunk((data) => {
      let item = allItems.find(i => String(i.id) === String(data.id));
      if (!item) {
        item = {
          id: data.id,
          question: 'Interview Question',
          answer: '',
          source: 'voice',
          hasCode: false,
          timestamp: new Date().toISOString(),
          status: 'evaluating'
        };
        allItems.unshift(item);
        const card = renderCard(item, 0);
        card.classList.add('live-active');
        qaFeed.prepend(card);
        updateCounts();
        applyFilters();
      }
      item.answer = (item.answer || '') + (data.chunk || '');
      item.status = 'evaluating';
      let elem = document.getElementById(`answer-content-${item.id}`);
      if (!elem) {
        const existingCard = document.getElementById(`qa-card-${item.id}`);
        if (!existingCard) {
          const card = renderCard(item, 0);
          card.classList.add('live-active');
          qaFeed.prepend(card);
        }
        elem = document.getElementById(`answer-content-${item.id}`);
      }
      if (elem) {
        elem.innerHTML = formatAnswerContent(item.answer, 'evaluating', formatOptions(item));
      }
      const qElem = document.getElementById(`question-text-${item.id}`);
      if (qElem) {
        qElem.textContent = extractQuestionTitle(item.question, item.answer);
      }
      const badgeElem = document.getElementById(`status-badge-${item.id}`);
      if (badgeElem && !badgeElem.classList.contains('evaluating')) {
        badgeElem.className = 'card-status-badge evaluating';
        badgeElem.textContent = '⚡ Generating Answer...';
      }
      const card = document.getElementById(`qa-card-${item.id}`);
      if (card && !card.classList.contains('live-active')) {
        card.classList.add('live-active');
      }
    });

    window.qaApi.onQaAnswerComplete((data) => {
      let item = allItems.find(i => String(i.id) === String(data.id));
      if (!item) {
        item = {
          id: data.id,
          question: data.identifiedQuestion || 'Interview Question',
          answer: data.answer || '',
          source: 'voice',
          hasCode: /```/.test(data.answer || ''),
          timestamp: new Date().toISOString(),
          status: 'completed'
        };
        allItems.unshift(item);
        const card = renderCard(item, 0);
        qaFeed.prepend(card);
      } else {
        item.answer = data.answer || item.answer;
        item.hasCode = /```/.test(item.answer || '');
        item.status = 'completed';
        if (data.identifiedQuestion) {
          item.identifiedQuestion = data.identifiedQuestion;
        }
      }
      const elem = document.getElementById(`answer-content-${item.id}`);
      if (elem) {
        elem.innerHTML = formatAnswerContent(item.answer, 'completed', formatOptions(item));
      }
      const qElem = document.getElementById(`question-text-${item.id}`);
      if (qElem) {
        qElem.textContent = extractQuestionTitle(item.question, item.answer);
      }
      const badgeElem = document.querySelector(`#qa-card-${item.id} .card-confidence-badge`);
      if (badgeElem) {
        const status = answerStatus(item);
        badgeElem.className = `card-confidence-badge ${status.class}`;
        badgeElem.textContent = status.label;
      }
      const card = document.getElementById(`qa-card-${item.id}`);
      if (card) {
        card.classList.remove('live-active');
        card.classList.add('completed');
      }
      updateCounts();
      applyFilters();
    });

    window.qaApi.onQaHistoryCleared(() => {
      allItems = [];
      renderAllItems();
    });
  }
}


const qaCopyResetTimers = new WeakMap();

async function writeTextToClipboard(text) {
  const value = String(text ?? '');

  if (window.qaApi?.copyToClipboard) {
    try {
      const res = await window.qaApi.copyToClipboard(value);
      if (res?.success) {
        return;
      }
    } catch (err) {
      console.warn('Electron IPC clipboard write failed, using fallback:', err);
    }
  }

  if (navigator?.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch (err) {
      console.warn('Clipboard API denied, using fallback copy path:', err);
    }
  }

  const temporaryInput = document.createElement('textarea');
  temporaryInput.value = value;
  temporaryInput.setAttribute('readonly', '');
  temporaryInput.style.position = 'fixed';
  temporaryInput.style.left = '-9999px';
  temporaryInput.style.top = '0';
  document.body.appendChild(temporaryInput);
  temporaryInput.select();
  const copied = document.execCommand('copy');
  document.body.removeChild(temporaryInput);
  if (!copied) {
    throw new Error('Clipboard write failed');
  }
}

function stripModelAttribution(text) {
  return String(text ?? '')
    .replace(/\r?\n\r?\n?---\r?\n\*Model:[^\r\n]*\*\s*$/i, '')
    .replace(/\r?\n?\*Model:[^\r\n]*\*\s*$/i, '')
    .trim();
}

function cleanAnswerForCopy(text) {
  const withoutModel = stripModelAttribution(text);
  return withoutModel
    .replace(/^(?:\*{0,2}🎯\s*Question:\*{0,2}|🎯\s*Question:?)\s*[^\r\n]*(?:\r?\n)+/i, '')
    .trim();
}

function showQaCopyFeedback(button, copiedLabel = 'Copied', defaultLabel = 'Copy') {
  if (!button) return;
  const prevTimer = qaCopyResetTimers.get(button);
  if (prevTimer) {
    clearTimeout(prevTimer);
  }

  const labelSpan = button.querySelector('span');
  button.classList.add('copied');
  if (labelSpan) {
    labelSpan.textContent = copiedLabel;
  } else {
    button.textContent = copiedLabel;
  }

  const timer = setTimeout(() => {
    button.classList.remove('copied');
    if (labelSpan) {
      labelSpan.textContent = defaultLabel;
    } else {
      button.textContent = defaultLabel;
    }
    qaCopyResetTimers.delete(button);
  }, 1500);
  qaCopyResetTimers.set(button, timer);
}

function setupQaAskBar() {
  const inputEl = document.getElementById('qa-ask-input');
  const sendBtn = document.getElementById('qa-ask-send');
  if (!inputEl || !sendBtn) return;

  let isSending = false;

  const submitQuestion = async () => {
    const question = inputEl.value.trim();
    if (!question || isSending || !window.qaApi?.askFollowUpQuestion) return;

    isSending = true;
    sendBtn.disabled = true;
    sendBtn.textContent = 'Asking...';
    inputEl.value = '';
    inputEl.style.height = 'auto';

    try {
      await window.qaApi.askFollowUpQuestion({ question });
    } catch (err) {
      console.error('Failed to ask question from the Answers tab:', err);
    } finally {
      isSending = false;
      sendBtn.disabled = false;
      sendBtn.textContent = 'Ask';
    }
  };

  sendBtn.addEventListener('click', submitQuestion);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitQuestion();
    }
  });
  inputEl.addEventListener('input', () => {
    inputEl.style.height = 'auto';
    inputEl.style.height = `${Math.min(inputEl.scrollHeight, 88)}px`;
  });
}

async function init() {
  if (qaFeed) {
    qaFeed.classList.toggle('flashcard-mode', isFlashcardMode);
  }
  if (viewModeBtn) {
    viewModeBtn.classList.toggle('active', isFlashcardMode);
    viewModeBtn.textContent = isFlashcardMode ? '📋 Full Teleprompter' : '⚡ Flashcard Mode';
    viewModeBtn.setAttribute('data-tooltip', isFlashcardMode
      ? 'Currently in Flashcard Mode (High-speed glance reading). Click for Full Teleprompter.'
      : 'Switch to Quick-Glance Flashcard Mode (Prominent spoken answer & top highlights)');
  }
  setupListeners();
  setupQaAskBar();
  if (window.qaApi?.getQaHistory) {
    try {
      const history = await window.qaApi.getQaHistory();
      if (Array.isArray(history)) {
        // Reverse so most recent Q&A items appear at the top of the feed
        allItems = [...history].reverse();
        renderAllItems();
      }
    } catch (err) {
      console.error('Failed to load initial Q&A history:', err);
    }
  }
}

document.addEventListener('DOMContentLoaded', init);
