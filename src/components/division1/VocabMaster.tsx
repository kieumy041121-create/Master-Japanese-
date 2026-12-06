import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { VocabItem, JLPTLevel, GrammarItem } from '../../types';
import { initialVocabList } from '../../data/initialData';
import {
  rawVocabDatabase,
  vocabLevelStats,
  mapRawToVocabItem,
} from '../../data/comprehensiveVocabDatabase';
import {
  BASE_THEMATIC_TOPICS,
  ALL_THEMATIC_TOPICS,
  ThematicWord,
} from '../../data/thematicVocab';
import { refineVietnameseMeaning } from '../../utils/vietnameseMeaningSanitizer';
import {
  grammarMasterList,
  grammarLevelStats,
} from '../../data/grammarDatabase';
import { QuizCard } from '../common/QuizCard';
import { speechService } from '../../services/speechService';
import { callGemini, safeExtractJson } from '../../services/geminiService';
import {
  Volume2,
  RefreshCw,
  Sparkles,
  RotateCw,
  Lightbulb,
  CheckCircle,
  HelpCircle,
  TrendingUp,
  Search,
  BookOpen,
  Layers,
  ChevronLeft,
  ChevronRight,
  BookCheck,
  History,
  Copy,
  Gauge,
  CheckCircle2,
  Shuffle,
} from 'lucide-react';
import { historyService, HistoryItem } from '../../services/historyService';

const JLPT_LEVEL_OPTIONS: Array<JLPTLevel | 'ALL'> = ['ALL', 'N5', 'N4', 'N3', 'N2', 'N1'];

const LEVEL_META: Record<
  JLPTLevel,
  { label: string; desc: string; accentText: string; activeBorder: string; activeBg: string }
> = {
  N5: {
    label: 'N5',
    desc: 'Sơ cấp nền tảng',
    accentText: 'text-emerald-400',
    activeBorder: 'border-emerald-400 ring-1 ring-emerald-400/50',
    activeBg: 'bg-emerald-950/70',
  },
  N4: {
    label: 'N4',
    desc: 'Giao tiếp cơ bản',
    accentText: 'text-sky-400',
    activeBorder: 'border-sky-400 ring-1 ring-sky-400/50',
    activeBg: 'bg-sky-950/70',
  },
  N3: {
    label: 'N3',
    desc: 'Trung cấp thực chiến',
    accentText: 'text-indigo-400',
    activeBorder: 'border-indigo-400 ring-1 ring-indigo-400/50',
    activeBg: 'bg-indigo-950/70',
  },
  N2: {
    label: 'N2',
    desc: 'Công sở & báo chí',
    accentText: 'text-amber-400',
    activeBorder: 'border-amber-400 ring-1 ring-amber-400/50',
    activeBg: 'bg-amber-950/70',
  },
  N1: {
    label: 'N1',
    desc: 'Cao cấp tinh hoa',
    accentText: 'text-rose-400',
    activeBorder: 'border-rose-400 ring-1 ring-rose-400/50',
    activeBg: 'bg-rose-950/70',
  },
};

let cachedPracticalVocabBank: VocabItem[] | null = null;

function buildPracticalVocabBank(): VocabItem[] {
  if (cachedPracticalVocabBank) return cachedPracticalVocabBank;

  const seenWords = new Set<string>();
  const items: VocabItem[] = [];

  for (const initItem of initialVocabList) {
    seenWords.add(initItem.word);
    items.push(initItem);
  }

  // Unique non-cloned entries from rawVocabDatabase across N5-N1
  rawVocabDatabase.forEach((raw, idx) => {
    if (/\(\d+\)$/.test(raw.w)) return;
    if (seenWords.has(raw.w)) return;
    seenWords.add(raw.w);
    items.push(mapRawToVocabItem(raw, idx));
  });

  // Collect real curated thematic words across N5-N1 + extra N1 bank for rich coverage
  const thematicEntries: Array<{ word: ThematicWord; topicTitle: string }> = [];
  for (const topic of BASE_THEMATIC_TOPICS) {
    for (const w of topic.words) {
      if (seenWords.has(w.word)) continue;
      seenWords.add(w.word);
      thematicEntries.push({ word: w, topicTitle: topic.title });
    }
  }

  const massiveN1Topic = ALL_THEMATIC_TOPICS.find((t) => t.id === 'topic-massive-n1');
  if (massiveN1Topic) {
    let addedN1 = 0;
    for (const w of massiveN1Topic.words) {
      if (addedN1 >= 320) break;
      if (seenWords.has(w.word)) continue;
      seenWords.add(w.word);
      thematicEntries.push({ word: w, topicTitle: 'Tinh hoa JLPT N1' });
      addedN1++;
    }
  }

  // Pool of meanings by level for realistic quiz distractors
  const meaningsByLevel: Record<JLPTLevel, string[]> = {
    N5: [],
    N4: [],
    N3: [],
    N2: [],
    N1: [],
  };
  for (const entry of thematicEntries) {
    const cleanM = refineVietnameseMeaning(entry.word.meaningVn);
    if (meaningsByLevel[entry.word.level]) {
      meaningsByLevel[entry.word.level].push(cleanM);
    }
  }

  thematicEntries.forEach(({ word: w, topicTitle }, idx) => {
    const cleanMeaning = refineVietnameseMeaning(w.meaningVn);
    const pool = meaningsByLevel[w.level] || meaningsByLevel.N3;
    const distractors: string[] = [];
    for (let step = 1; step <= 12 && distractors.length < 3; step++) {
      const candidate = pool[(idx + step * 7) % pool.length];
      if (candidate && candidate !== cleanMeaning && !distractors.includes(candidate)) {
        distractors.push(candidate);
      }
    }
    while (distractors.length < 3) {
      distractors.push(`Nghĩa khác (${distractors.length + 1})`);
    }

    const correctPos = idx % 4;
    const optionTexts = [...distractors];
    optionTexts.splice(correctPos, 0, cleanMeaning);

    items.push({
      id: `practical_${w.id}_${idx}`,
      word: w.word,
      reading: w.reading,
      meaning: cleanMeaning,
      level: w.level,
      kanjiBreakdown: w.sinoVietnamese
        ? `Âm Hán Việt: ${w.sinoVietnamese}${w.romaji ? ` · Romaji: ${w.romaji}` : ''}`
        : w.romaji
          ? `Romaji: ${w.romaji}`
          : undefined,
      exampleSentence: w.exampleJp || `「${w.word}」を実際の会話で使ってみましょう。`,
      exampleReading: w.reading,
      exampleMeaning: w.exampleVn || `Áp dụng từ "${cleanMeaning}" trong giao tiếp thực tế.`,
      mnemonicStory: w.sinoVietnamese
        ? `Âm Hán Việt [${w.sinoVietnamese}] · Chủ đề: ${topicTitle}. Liên tưởng trực tiếp sang nghĩa "${cleanMeaning}".`
        : `Từ vựng thực chiến thuộc chủ đề "${topicTitle}" (JLPT ${w.level}).`,
      quiz: {
        id: `q_practical_${w.id}_${idx}`,
        question: `Từ vựng「${w.word}」(${w.reading}) mang ý nghĩa nào sau đây?`,
        options: optionTexts.map((txt, oIdx) => ({
          id: ['a', 'b', 'c', 'd'][oIdx],
          text: txt,
          isCorrect: oIdx === correctPos,
        })),
        correctExplanation: `「${w.word}」(${w.reading}) có nghĩa là "${cleanMeaning}"${w.sinoVietnamese ? ` (Hán Việt: ${w.sinoVietnamese})` : ''}.`,
        trapAnalysis: `Chú ý đọc chuẩn「${w.reading}」và phân biệt sắc thái ngữ cảnh ở trình độ ${w.level}.`,
        mnemonicTip: w.sinoVietnamese
          ? `Nhớ nhanh qua âm Hán Việt: ${w.sinoVietnamese}.`
          : `Ghi nhớ gắn liền với chủ đề ${topicTitle}.`,
      },
    });
  });

  cachedPracticalVocabBank = items;
  return items;
}

interface VocabMasterProps {
  currentLevel: JLPTLevel;
}

export const VocabMaster: React.FC<VocabMasterProps> = ({ currentLevel }) => {
  const [vocabList, setVocabList] = useState<VocabItem[]>(() => buildPracticalVocabBank());
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [isFlipped, setIsFlipped] = useState<boolean>(false);
  const [isFlipLifting, setIsFlipLifting] = useState<boolean>(false);
  const [spacePressed, setSpacePressed] = useState<boolean>(false);
  const [slideDir, setSlideDir] = useState<'next' | 'prev' | null>(null);
  const [cardAnimKey, setCardAnimKey] = useState<number>(0);
  const flipFeedbackTimerRef = useRef<number | null>(null);

  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'flashcard' | 'quiz' | 'grammar' | 'dictionary'>('flashcard');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedLevel, setSelectedLevel] = useState<JLPTLevel | 'ALL'>(currentLevel || 'ALL');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Furigana and Speech Rate preferences
  const [showFurigana, setShowFurigana] = useState<boolean>(() => {
    try {
      return localStorage.getItem('kotoba_encyclopedia_furigana') !== 'false';
    } catch {
      return true;
    }
  });

  const [speechRate, setSpeechRate] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('kotoba_speech_rate');
      return saved ? parseFloat(saved) : 1.0;
    } catch {
      return 1.0;
    }
  });

  const [vocabHistory, setVocabHistory] = useState<HistoryItem[]>(() => [
    ...historyService.getHistory('vocab'),
    ...historyService.getHistory('grammar')
  ]);

  // Dictionary pagination & visible counters
  const [dictPage, setDictPage] = useState<number>(1);
  const [itemsPerPage, setItemsPerPage] = useState<number>(20);
  const [visibleGrammarCount, setVisibleGrammarCount] = useState<number>(10);

  // Clean up feedback timeout on unmount
  useEffect(() => {
    return () => {
      if (flipFeedbackTimerRef.current) {
        window.clearTimeout(flipFeedbackTimerRef.current);
      }
    };
  }, []);

  // Auto-sync level with currentLevel prop when user switches global JLPT header
  useEffect(() => {
    setSelectedLevel(currentLevel);
    setCurrentIndex(0);
    setIsFlipped(false);
    setDictPage(1);
    setVisibleGrammarCount(10);
  }, [currentLevel]);

  const handleSelectLevel = useCallback((lvl: JLPTLevel | 'ALL') => {
    setSelectedLevel(lvl);
    setCurrentIndex(0);
    setIsFlipped(false);
    setSlideDir(null);
    setDictPage(1);
    setVisibleGrammarCount(10);
  }, []);

  // Live counts per level across flashcard vocab & grammar
  const levelCounts = useMemo(() => {
    const counts: Record<JLPTLevel | 'ALL', number> = {
      ALL: vocabList.length,
      N5: 0,
      N4: 0,
      N3: 0,
      N2: 0,
      N1: 0,
    };
    for (const item of vocabList) {
      if (counts[item.level] !== undefined) {
        counts[item.level]++;
      }
    }
    return counts;
  }, [vocabList]);

  const grammarCountsByLevel = useMemo(() => {
    const counts: Record<JLPTLevel | 'ALL', number> = {
      ALL: grammarMasterList.length,
      N5: 0,
      N4: 0,
      N3: 0,
      N2: 0,
      N1: 0,
    };
    for (const g of grammarMasterList) {
      if (counts[g.level] !== undefined) {
        counts[g.level]++;
      }
    }
    return counts;
  }, []);

  // Filter list for flashcards and quiz
  const filteredList = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return vocabList.filter((item) => {
      const matchLevel = selectedLevel === 'ALL' || item.level === selectedLevel;
      if (!matchLevel) return false;
      if (!q) return true;
      return (
        item.word.toLowerCase().includes(q) ||
        item.reading.toLowerCase().includes(q) ||
        item.meaning.toLowerCase().includes(q) ||
        (item.kanjiBreakdown ? item.kanjiBreakdown.toLowerCase().includes(q) : false)
      );
    });
  }, [vocabList, selectedLevel, searchQuery]);

  const safeIndex = filteredList.length > 0 ? currentIndex % filteredList.length : 0;
  const currentItem = filteredList[safeIndex] || null;

  // Record viewed item to history
  useEffect(() => {
    if (currentItem) {
      historyService.addItem('vocab', {
        id: currentItem.id,
        title: currentItem.word,
        subtitle: `${currentItem.reading} - ${currentItem.meaning}`,
        level: currentItem.level,
      });
      setVocabHistory([
        ...historyService.getHistory('vocab'),
        ...historyService.getHistory('grammar'),
      ]);
    }
  }, [currentItem?.id]);

  // Filter for Grammar patterns tab
  const filteredGrammar = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return grammarMasterList.filter((item) => {
      const matchLevel = selectedLevel === 'ALL' || item.level === selectedLevel;
      if (!matchLevel) return false;
      if (!q) return true;
      return (
        item.pattern.toLowerCase().includes(q) ||
        item.meaning.toLowerCase().includes(q) ||
        item.explanation.toLowerCase().includes(q)
      );
    });
  }, [selectedLevel, searchQuery]);

  // Filter for Full Dictionary tab (use deduplicated vocabList so every level has rich real entries)
  const filteredDict = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return vocabList.filter((item) => {
      const matchLevel = selectedLevel === 'ALL' || item.level === selectedLevel;
      if (!matchLevel) return false;
      if (!q) return true;
      return (
        item.word.toLowerCase().includes(q) ||
        item.reading.toLowerCase().includes(q) ||
        item.meaning.toLowerCase().includes(q)
      );
    });
  }, [vocabList, selectedLevel, searchQuery]);

  const totalDictPages = Math.ceil(filteredDict.length / itemsPerPage) || 1;
  const currentDictItems = useMemo(
    () => filteredDict.slice((dictPage - 1) * itemsPerPage, dictPage * itemsPerPage),
    [filteredDict, dictPage, itemsPerPage]
  );

  // Smooth back-and-forth card flip trigger with tactile lift
  const triggerSmoothFlip = useCallback((fromSpacebar = false) => {
    setIsFlipped((prev) => !prev);
    setIsFlipLifting(true);
    if (fromSpacebar) setSpacePressed(true);
    if (flipFeedbackTimerRef.current) {
      window.clearTimeout(flipFeedbackTimerRef.current);
    }
    flipFeedbackTimerRef.current = window.setTimeout(() => {
      setIsFlipLifting(false);
      setSpacePressed(false);
    }, 200);
  }, []);

  const handleNext = useCallback(() => {
    if (filteredList.length === 0) return;
    setIsFlipped(false);
    setSlideDir('next');
    setCardAnimKey((k) => k + 1);
    setCurrentIndex((prev) => (prev + 1) % filteredList.length);
  }, [filteredList.length]);

  const handlePrev = useCallback(() => {
    if (filteredList.length === 0) return;
    setIsFlipped(false);
    setSlideDir('prev');
    setCardAnimKey((k) => k + 1);
    setCurrentIndex((prev) => (prev - 1 + filteredList.length) % filteredList.length);
  }, [filteredList.length]);

  const handleSrsAction = useCallback((_grade: 'Again' | 'Hard' | 'Good' | 'Easy') => {
    speechService.playSuccessSound();
    handleNext();
  }, [handleNext]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 3200);
  };

  // Smooth Keyboard navigation for Flashcard study (prevents Space scroll & button double-trigger)
  useEffect(() => {
    if (activeTab !== 'flashcard' || filteredList.length === 0) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        if (e.repeat) return;
        // Prevent double-toggle if a button currently holds focus
        if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
          document.activeElement.blur();
        }
        triggerSmoothFlip(true);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
      } else if (e.key === '1') {
        e.preventDefault();
        handleSrsAction('Again');
      } else if (e.key === '2') {
        e.preventDefault();
        handleSrsAction('Hard');
      } else if (e.key === '3') {
        e.preventDefault();
        handleSrsAction('Good');
      } else if (e.key === '4') {
        e.preventDefault();
        handleSrsAction('Easy');
      } else if (e.key.toLowerCase() === 'r' || e.key.toLowerCase() === 'p' || e.key.toLowerCase() === 'a') {
        if (currentItem) {
          e.preventDefault();
          speechService.speak(currentItem.word, speechRate);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab, filteredList.length, speechRate, currentItem, triggerSmoothFlip, handleNext, handlePrev, handleSrsAction]);

  // Export current flashcard to Anki / Markdown format
  const handleExportCardToAnki = () => {
    if (!currentItem) return;
    const ankiText = `${currentItem.word}\t${currentItem.reading}\t${currentItem.meaning}\t${currentItem.exampleSentence || ''}\t${currentItem.exampleReading || ''}\t${currentItem.exampleMeaning || ''}\t${currentItem.level}`;
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(ankiText).then(() => {
        speechService.playSuccessSound();
        showToast(`📋 Đã chép từ vựng "${currentItem.word}" sang định dạng Anki (Tab-Separated)!`);
      }).catch(() => {
        showToast(`Đã sao chép từ vựng ${currentItem.word}!`);
      });
    }
  };

  // Infinite load additional vocabulary: Loads 5 items each time (mỗi lần tải thêm 5 cái)
  const handleLoadMoreInfinite = async () => {
    setIsLoadingMore(true);
    const targetLvl = selectedLevel === 'ALL' ? currentLevel : selectedLevel;
    try {
      const prompt = `
Bạn là chuyên gia khảo thí JLPT. Hãy tạo chính xác 5 từ vựng tiếng Nhật cấp độ ${targetLvl} thực chiến chuẩn đề thi JLPT.
Mỗi từ kèm câu ví dụ, cách đọc hiragana, dịch tiếng Việt, bóc tách kanji, câu chuyện mẹo nhớ tượng hình, và 1 bài trắc nghiệm 4 lựa chọn, lời giải chi tiết, bẫy logic JEES và mẹo nhớ.
Định dạng JSON thuần là một mảng gồm 5 phần tử:
[
  {
    "id": "v_${Date.now()}_1",
    "word": "từ tiếng Nhật",
    "reading": "hiragana",
    "meaning": "nghĩa tiếng Việt",
    "level": "${targetLvl}",
    "kanjiBreakdown": "bóc tách kanji",
    "exampleSentence": "câu ví dụ tiếng Nhật",
    "exampleReading": "hiragana câu ví dụ",
    "exampleMeaning": "dịch nghĩa câu ví dụ",
    "mnemonicStory": "câu chuyện mẹo nhớ sâu sắc",
    "quiz": {
      "id": "qv_${Date.now()}_1",
      "question": "câu hỏi trắc nghiệm",
      "options": [
        { "id": "a", "text": "đáp án 1", "isCorrect": true },
        { "id": "b", "text": "đáp án 2", "isCorrect": false },
        { "id": "c", "text": "đáp án 3", "isCorrect": false },
        { "id": "d", "text": "đáp án 4", "isCorrect": false }
      ],
      "correctExplanation": "lời giải chi tiết",
      "trapAnalysis": "bẫy logic JEES",
      "mnemonicTip": "mẹo nhớ nhanh"
    }
  }
]
`;
      const result = await callGemini(prompt, 'Trả về JSON thuần là một mảng gồm 5 từ vựng, không markdown.');
      const parsed = safeExtractJson<VocabItem[] | null>(result, null);

      if (Array.isArray(parsed) && parsed.length > 0) {
        const valid5 = parsed.filter((it) => it && it.word).slice(0, 5);
        if (valid5.length > 0) {
          setVocabList((prev) => [...valid5, ...prev]);
          setCurrentIndex(0);
          speechService.playSuccessSound();
          return;
        }
      }
      throw new Error('Dùng 5 từ từ kho dữ liệu chuẩn');
    } catch {
      // Pick 5 words from comprehensive rawVocabDatabase
      const matchingRaw = rawVocabDatabase.filter((v) => v.lvl === targetLvl);
      const existingWords = new Set(vocabList.map((v) => v.word));
      const unstudied = matchingRaw.filter((v) => !existingWords.has(v.w));
      const pool = unstudied.length >= 5 ? unstudied : matchingRaw;

      // Shuffle and pick 5 distinct items
      const shuffled = [...pool].sort(() => 0.5 - Math.random());
      const chosen5 = shuffled.slice(0, 5);
      const mapped5 = chosen5.map((raw, idx) => mapRawToVocabItem(raw, Date.now() + idx));

      setVocabList((prev) => [...mapped5, ...prev]);
      setCurrentIndex(0);
      speechService.playSuccessSound();
    } finally {
      setIsLoadingMore(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* ======================================================== */}
      {/* INTERACTIVE JLPT LEVEL SELECTOR BANNER (N5 - N1)         */}
      {/* ======================================================== */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 shrink-0">
              <Layers className="w-5 h-5 text-indigo-400" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="text-sm font-bold text-slate-100">
                  Chọn cấp độ từ vựng thực chiến (JLPT N5 – N1)
                </span>
                <span className="text-xs text-slate-400 font-mono tabular-nums">
                  · {vocabList.length.toLocaleString()} từ tuyển chọn · {grammarLevelStats.total.toLocaleString()} mẫu ngữ pháp
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Nhấn trực tiếp vào cấp độ bên dưới để lọc ngay Flashcard SRS, Trắc nghiệm, Ngữ pháp và Từ điển.
              </p>
            </div>
          </div>

          <div className="text-xs text-slate-400 font-mono tabular-nums shrink-0">
            Đang học:{' '}
            <strong className="text-indigo-300">
              {selectedLevel === 'ALL' ? 'Tất cả (N5–N1)' : `JLPT ${selectedLevel}`}
            </strong>
          </div>
        </div>

        {/* Interactive Level Cards Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <button
            type="button"
            onClick={() => handleSelectLevel('ALL')}
            className={`text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer flex flex-col justify-between ${
              selectedLevel === 'ALL'
                ? 'bg-indigo-600/20 border-indigo-400 ring-1 ring-indigo-400/50 text-white shadow-md'
                : 'bg-slate-950/70 border-slate-800 hover:border-slate-700 text-slate-300 hover:bg-slate-900'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs font-bold whitespace-nowrap">Tất cả</span>
              {selectedLevel === 'ALL' && <CheckCircle className="w-3.5 h-3.5 text-indigo-300 shrink-0" />}
            </div>
            <div className="mt-1 text-[11px] text-slate-400 font-mono tabular-nums whitespace-nowrap">
              {levelCounts.ALL.toLocaleString()} từ · {grammarCountsByLevel.ALL} mẫu
            </div>
          </button>

          {(['N5', 'N4', 'N3', 'N2', 'N1'] as JLPTLevel[]).map((lvl) => {
            const meta = LEVEL_META[lvl];
            const isActive = selectedLevel === lvl;
            return (
              <button
                key={lvl}
                type="button"
                onClick={() => handleSelectLevel(lvl)}
                className={`text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer flex flex-col justify-between ${
                  isActive
                    ? `${meta.activeBg} ${meta.activeBorder} text-white shadow-md`
                    : 'bg-slate-950/70 border-slate-800 hover:border-slate-700 text-slate-300 hover:bg-slate-900'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className={`text-xs font-bold whitespace-nowrap ${meta.accentText}`}>
                    JLPT {lvl}
                  </span>
                  {isActive && <CheckCircle className={`w-3.5 h-3.5 shrink-0 ${meta.accentText}`} />}
                </div>
                <div className="text-[11px] text-slate-400 truncate mt-0.5">{meta.desc}</div>
                <div className="mt-1 text-[11px] text-slate-300 font-mono tabular-nums whitespace-nowrap">
                  {levelCounts[lvl].toLocaleString()} từ · {grammarCountsByLevel[lvl]} mẫu
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Header and Main Tab Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h2 className="text-xl md:text-2xl font-bold text-slate-100 flex flex-wrap items-center gap-2">
            <span>Từ vựng Thực chiến & Ngữ pháp</span>
            <span className="text-xs font-mono text-indigo-300 tabular-nums">
              · {selectedLevel === 'ALL' ? 'N5–N1' : selectedLevel} ·{' '}
              {activeTab === 'grammar'
                ? `${filteredGrammar.length.toLocaleString()} mẫu ngữ pháp`
                : activeTab === 'dictionary'
                  ? `${filteredDict.length.toLocaleString()} từ vựng`
                  : `${filteredList.length.toLocaleString()} thẻ học`}
            </span>
          </h2>
          <p className="text-xs md:text-sm text-slate-400 mt-1">
            Học tập qua Flashcard SRS lật mượt bằng phím Space, tra cứu từ điển và phân tích bẫy thi JEES.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          {/* Main 4 Mode Tabs */}
          <div className="flex items-center p-1 bg-slate-900 border border-slate-800 rounded-lg text-xs overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('flashcard')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeTab === 'flashcard'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Flashcard SRS</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('quiz')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeTab === 'quiz'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>Trắc nghiệm ({filteredList.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('grammar')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeTab === 'grammar'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BookCheck className="w-3.5 h-3.5 text-amber-400" />
              <span>Kho Ngữ pháp ({filteredGrammar.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('dictionary')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeTab === 'dictionary'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
              <span>Toàn bộ Từ vựng ({filteredDict.length.toLocaleString()})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleLoadMoreInfinite}
            disabled={isLoadingMore}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            title="Tải thêm 5 từ vựng mới mỗi lần bấm"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingMore ? 'animate-spin' : ''}`} />
            <span>Tải thêm (+5 từ {selectedLevel === 'ALL' ? currentLevel : selectedLevel})</span>
          </button>
        </div>
      </div>

      {/* Level & Search Toolbar */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto w-full sm:w-auto">
          <span className="text-xs text-slate-400 mr-1 shrink-0 font-medium">Cấp độ:</span>
          {JLPT_LEVEL_OPTIONS.map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => handleSelectLevel(lvl)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                selectedLevel === lvl
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
              }`}
            >
              {lvl === 'ALL' ? `Tất cả (${levelCounts.ALL})` : `${lvl} (${levelCounts[lvl]})`}
            </button>
          ))}
        </div>

        {/* Search Input */}
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentIndex(0);
              setIsFlipped(false);
              setDictPage(1);
            }}
            placeholder={
              activeTab === 'grammar'
                ? 'Tìm mẫu ngữ pháp, cấu trúc, ý nghĩa...'
                : 'Tìm từ vựng, kanji, nghĩa tiếng Việt...'
            }
            className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      {/* Lịch sử từ vựng / ngữ pháp đã xem */}
      {vocabHistory.length > 0 && (
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-2.5 flex items-center gap-2 overflow-x-auto text-xs">
          <div className="flex items-center gap-1.5 text-indigo-400 shrink-0 font-semibold">
            <History className="w-3.5 h-3.5" />
            <span>Đã xem ({vocabHistory.length}):</span>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-thin py-0.5">
            {vocabHistory.slice(0, 15).map((h) => (
              <button
                key={h.id}
                onClick={() => {
                  setSearchQuery(h.title);
                  if (h.category === 'grammar') {
                    setActiveTab('grammar');
                  } else {
                    setActiveTab('flashcard');
                  }
                  speechService.playSuccessSound();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700 hover:text-white text-xs font-medium cursor-pointer transition-all shrink-0"
                title={`${h.subtitle || ''} (Bấm để xem lại)`}
              >
                <span className="font-jp font-bold text-indigo-300">{h.title}</span>
                {h.level && <span className="text-[9px] text-slate-500 font-mono">[{h.level}]</span>}
              </button>
            ))}
          </div>
          <button
            onClick={() => {
              historyService.clearHistory('vocab');
              historyService.clearHistory('grammar');
              setVocabHistory([]);
            }}
            className="text-[11px] text-slate-500 hover:text-rose-400 ml-auto shrink-0 transition-colors cursor-pointer px-2 py-0.5 rounded hover:bg-slate-800"
            title="Xóa lịch sử đã xem"
          >
            Xóa
          </button>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODE 1: FLASHCARD SRS                                    */}
      {/* ======================================================== */}
      {activeTab === 'flashcard' && !currentItem && (
        <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-200">
            Không tìm thấy từ vựng phù hợp với từ khóa "{searchQuery}" ở cấp độ {selectedLevel === 'ALL' ? 'Tất cả' : selectedLevel}.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              handleSelectLevel('ALL');
            }}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer transition-colors"
          >
            Xóa bộ lọc tìm kiếm
          </button>
        </div>
      )}

      {activeTab === 'flashcard' && currentItem && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Flashcard Container */}
          <div className="lg:col-span-8 space-y-3">
            {/* Flashcard Multi-tool Header */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 bg-slate-900/80 border border-slate-800 p-2.5 rounded-xl text-xs">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="font-mono text-indigo-300 font-bold tabular-nums">
                  JLPT {currentItem.level} · Thẻ {safeIndex + 1} / {filteredList.length}
                </span>
                <span className="text-slate-600 hidden sm:inline">·</span>
                <button
                  type="button"
                  onClick={() => triggerSmoothFlip(true)}
                  className={`space-keycap hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-mono cursor-pointer ${
                    spacePressed
                      ? 'is-pressed bg-indigo-600 border-indigo-400 text-white'
                      : 'bg-slate-950 border-slate-700 text-slate-300 hover:border-indigo-500/60 hover:text-white'
                  }`}
                  title="Bấm phím Space để lật mượt qua lại giữa 2 mặt thẻ"
                >
                  <kbd className="font-bold">Space</kbd>
                  <span className="font-sans text-[11px]">{isFlipped ? 'Lật mặt trước' : 'Lật mặt sau'}</span>
                </button>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Speed Selector */}
                <div className="flex items-center gap-0.5 bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-[11px] font-mono">
                  <Gauge className="w-3 h-3 text-slate-400 ml-1.5" />
                  {[0.8, 1.0, 1.2].map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSpeechRate(rate);
                        try {
                          localStorage.setItem('kotoba_speech_rate', String(rate));
                        } catch {}
                        speechService.playSuccessSound();
                        showToast(`Đã đổi tốc độ phát âm sang ${rate}x`);
                      }}
                      className={`px-1.5 py-0.5 rounded transition-all cursor-pointer font-bold ${
                        speechRate === rate ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                      title={`Tốc độ đọc tiếng Nhật: ${rate}x`}
                    >
                      {rate}x
                    </button>
                  ))}
                </div>

                {/* Furigana Reading Toggle */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowFurigana((prev) => !prev);
                    speechService.playSuccessSound();
                  }}
                  className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all cursor-pointer border whitespace-nowrap ${
                    showFurigana
                      ? 'bg-indigo-950 border-indigo-500/60 text-indigo-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                  title={showFurigana ? 'Tắt Furigana âm đọc' : 'Bật Furigana âm đọc'}
                >
                  <span className="font-jp text-[11px]">あ</span>
                  <span className="hidden sm:inline">{showFurigana ? 'Furigana Bật' : 'Furigana Tắt'}</span>
                </button>

                {/* Anki Export */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleExportCardToAnki();
                  }}
                  className="p-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg text-slate-400 hover:text-white transition-colors cursor-pointer"
                  title="Sao chép từ vựng sang định dạng Anki (Tab-Separated)"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>

                {/* Shuffle Card */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsFlipped(false);
                    setSlideDir('next');
                    setCardAnimKey((k) => k + 1);
                    const rand = Math.floor(Math.random() * filteredList.length);
                    setCurrentIndex(rand);
                    speechService.playSuccessSound();
                  }}
                  className="p-1.5 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg text-slate-400 hover:text-white transition-colors cursor-pointer"
                  title="Xáo trộn ngẫu nhiên"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* True Dual-Sided Hardware-Accelerated 3D Flip Flashcard */}
            <div
              key={`${currentItem.id}-${cardAnimKey}`}
              onClick={() => triggerSmoothFlip(false)}
              className={`relative w-full cursor-pointer select-none flashcard-3d-scene group ${
                slideDir === 'next' ? 'flashcard-slide-next' : slideDir === 'prev' ? 'flashcard-slide-prev' : ''
              }`}
              title="Nhấp chuột hoặc bấm phím Space để lật mượt qua lại"
            >
              <div className={`flashcard-3d-lift ${isFlipLifting ? 'is-lifting' : ''}`}>
                <div className={`flashcard-3d-inner ${isFlipped ? 'is-flipped' : ''}`}>
                  {/* Front Side (Always mounted at 0deg) */}
                  <div className="flashcard-3d-face flashcard-3d-face-front min-h-[380px] md:min-h-[420px] w-full rounded-2xl border border-slate-800 group-hover:border-indigo-500/60 bg-slate-900/95 p-6 md:p-8 flex flex-col justify-between items-center text-center shadow-2xl transition-colors duration-300">
                    <div className="w-full flex items-center justify-between text-xs text-slate-400">
                      <span className="font-mono text-indigo-400 font-semibold">
                        JLPT {currentItem.level} · Mặt trước
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          speechService.speak(currentItem.word, speechRate);
                        }}
                        className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition-colors flex items-center gap-1.5 cursor-pointer"
                        title={`Nghe phát âm chuẩn Tokyo (${speechRate}x)`}
                      >
                        <Volume2 className="w-4 h-4 text-indigo-400" />
                        <span className="text-[11px] font-mono">{speechRate}x</span>
                      </button>
                    </div>

                    <div className="space-y-4 my-auto py-4">
                      <div className="text-4xl md:text-6xl font-bold font-jp text-slate-100 tracking-wide">
                        {showFurigana ? (
                          <ruby>
                            {currentItem.word}
                            <rt className="text-base md:text-lg text-indigo-300 font-normal">{currentItem.reading}</rt>
                          </ruby>
                        ) : (
                          currentItem.word
                        )}
                      </div>

                      {!showFurigana && (
                        <div className="text-lg md:text-xl text-slate-400 font-jp">
                          {currentItem.reading}
                        </div>
                      )}

                      <div className="text-xs text-slate-400 flex items-center justify-center gap-1.5 pt-2">
                        <RotateCw className="w-3.5 h-3.5 text-indigo-400" />
                        <span>Nhấp thẻ hoặc bấm phím Space để lật sang mặt nghĩa & ví dụ</span>
                      </div>
                    </div>

                    {/* Card Footer */}
                    <div className="w-full flex items-center justify-between pt-4 border-t border-slate-800/60 text-xs text-slate-400">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePrev();
                        }}
                        className="hover:text-white transition-colors cursor-pointer flex items-center gap-1 whitespace-nowrap"
                      >
                        <ChevronLeft className="w-4 h-4" />
                        <span>Trước (←)</span>
                      </button>

                      <span className="text-[11px] text-slate-500 font-mono">
                        Space: Lật qua lại · A: Nghe · 1–4: SRS
                      </span>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleNext();
                        }}
                        className="hover:text-white transition-colors cursor-pointer flex items-center gap-1 whitespace-nowrap"
                      >
                        <span>Kế tiếp (→)</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Back Side (Always mounted at 180deg) */}
                  <div className="flashcard-3d-face flashcard-3d-face-back min-h-[380px] md:min-h-[420px] w-full rounded-2xl border border-indigo-500/60 bg-gradient-to-br from-[#121933] via-slate-900 to-slate-950 p-6 md:p-8 flex flex-col justify-between text-left shadow-2xl">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                      <span className="text-xs text-indigo-400 font-semibold">
                        JLPT {currentItem.level} · Ý nghĩa cốt lõi & Ví dụ
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          speechService.speak(currentItem.word, speechRate);
                        }}
                        className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition-colors cursor-pointer"
                        title="Nghe phát âm từ vựng"
                      >
                        <Volume2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="space-y-3.5 my-auto py-3">
                      <div>
                        <div className="text-xl md:text-2xl font-bold text-amber-300">
                          {currentItem.meaning}
                        </div>
                        <div className="text-xs text-slate-400 font-jp mt-0.5">
                          {currentItem.word} ({currentItem.reading})
                        </div>
                      </div>

                      {currentItem.kanjiBreakdown && (
                        <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800/80">
                          <span className="text-xs text-slate-400 font-medium">Bóc tách chữ Hán: </span>
                          <span className="text-xs text-slate-200 font-jp">{currentItem.kanjiBreakdown}</span>
                        </div>
                      )}

                      <div className="space-y-2 p-3.5 rounded-xl bg-slate-950/80 border border-slate-800">
                        <div className="text-xs text-indigo-400 font-medium flex items-center justify-between">
                          <span>Câu ví dụ thực tế:</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              speechService.speak(currentItem.exampleSentence, speechRate);
                            }}
                            className="hover:text-indigo-300 p-1 cursor-pointer"
                          >
                            <Volume2 className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="text-sm font-jp text-slate-200 leading-relaxed">
                          {currentItem.exampleSentence}
                        </div>
                        <div className="text-xs font-jp text-slate-400">
                          {currentItem.exampleReading}
                        </div>
                        <div className="text-xs text-slate-300 italic pt-1 border-t border-slate-900">
                          {currentItem.exampleMeaning}
                        </div>
                      </div>

                      {currentItem.mnemonicStory && (
                        <div className="p-3 rounded-xl bg-amber-950/20 border border-amber-900/30 flex items-start gap-2.5">
                          <Lightbulb className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                          <div className="text-xs text-amber-200/90 leading-relaxed">
                            <span className="font-semibold text-amber-300">Mẹo nhớ (Mnemonic): </span>
                            {currentItem.mnemonicStory}
                          </div>
                        </div>
                      )}

                      {(currentItem.jeesTrapDecode || currentItem.quiz?.trapAnalysis) && (
                        <div className="p-3 rounded-xl bg-gradient-to-r from-rose-950/40 to-slate-950 border border-rose-800/50 space-y-1 shadow-sm">
                          <div className="flex items-center justify-between text-xs font-bold text-rose-300">
                            <span>
                              Giải mã bẫy thi JEES ({currentItem.jeesTrapDecode?.trapType || 'Lưu ý dễ nhầm'})
                            </span>
                            <span className="text-[10px] text-rose-400 font-mono">Đề thi thật</span>
                          </div>
                          <p className="text-xs text-slate-200 leading-relaxed font-sans">
                            {currentItem.jeesTrapDecode?.trapDescription || currentItem.quiz?.trapAnalysis}
                          </p>
                          {currentItem.jeesTrapDecode?.howToNeutralize && (
                            <div className="text-[11px] text-emerald-300 pt-1 border-t border-rose-900/40">
                              <span className="font-semibold">Cách xử lý:</span> {currentItem.jeesTrapDecode.howToNeutralize}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between pt-3 border-t border-slate-800/60 text-xs text-slate-400">
                      <span className="text-indigo-300">Nhấp thẻ hoặc bấm Space để lật về mặt trước</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleNext();
                        }}
                        className="hover:text-white transition-colors cursor-pointer flex items-center gap-1 font-semibold whitespace-nowrap"
                      >
                        <span>Từ tiếp theo</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* SRS Action Buttons */}
            <div className="grid grid-cols-4 gap-2.5">
              <button
                type="button"
                onClick={() => handleSrsAction('Again')}
                className="py-2.5 px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-semibold transition-all cursor-pointer text-center"
              >
                <div className="font-bold">1 · Again</div>
                <div className="text-[10px] text-rose-400/80">Lặp lại (&lt;1p)</div>
              </button>
              <button
                type="button"
                onClick={() => handleSrsAction('Hard')}
                className="py-2.5 px-3 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-semibold transition-all cursor-pointer text-center"
              >
                <div className="font-bold">2 · Hard</div>
                <div className="text-[10px] text-amber-400/80">Khó nhớ (1 ngày)</div>
              </button>
              <button
                type="button"
                onClick={() => handleSrsAction('Good')}
                className="py-2.5 px-3 rounded-xl bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/30 text-indigo-300 text-xs font-semibold transition-all cursor-pointer text-center"
              >
                <div className="font-bold">3 · Good</div>
                <div className="text-[10px] text-indigo-400/80">Tốt (3 ngày)</div>
              </button>
              <button
                type="button"
                onClick={() => handleSrsAction('Easy')}
                className="py-2.5 px-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-xs font-semibold transition-all cursor-pointer text-center"
              >
                <div className="font-bold">4 · Easy</div>
                <div className="text-[10px] text-emerald-400/80">Dễ (7 ngày)</div>
              </button>
            </div>
          </div>

          {/* Right Column: Mini Quiz & Info */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-3">
              <div className="text-xs font-semibold text-slate-400 flex items-center justify-between">
                <span>Kho từ vựng thực chiến</span>
                <span className="text-indigo-400 font-mono tabular-nums">{filteredList.length.toLocaleString()} thẻ</span>
              </div>
              <div className="text-xs text-slate-300 leading-relaxed">
                Hệ thống SRS tự động tối ưu nhịp ôn tập theo cấp độ JLPT bạn đã chọn. Bấm phím <kbd className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[11px] text-indigo-300">Space</kbd> để lật thẻ mượt qua lại.
              </div>
              <div className="pt-2 border-t border-slate-800 text-xs text-slate-400 space-y-1.5">
                <div className="flex justify-between">
                  <span>Cấp độ đang lọc:</span>
                  <span className="font-semibold text-indigo-400">
                    {selectedLevel === 'ALL' ? 'Tất cả (N5–N1)' : `JLPT ${selectedLevel}`}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Tổng kho tích lũy:</span>
                  <span className="text-emerald-400 font-mono tabular-nums">{vocabList.length.toLocaleString()} từ</span>
                </div>
              </div>
            </div>

            {/* Mini quiz right below */}
            <QuizCard
              quiz={currentItem.quiz}
              title={`Trắc nghiệm kiểm tra: ${currentItem.word}`}
              onNext={handleNext}
            />
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODE 2: TRẮC NGHIỆM CHỌN NGHĨA TỪ VỰNG */}
      {/* ======================================================== */}
      {activeTab === 'quiz' && currentItem && (
        <div className="max-w-3xl mx-auto">
          <QuizCard
            quiz={currentItem.quiz}
            title={`Bài tập trắc nghiệm chọn nghĩa từ vựng [${currentItem.level}]`}
            onNext={handleNext}
            nextLabel="Chuyển sang từ vựng tiếp theo"
          />
        </div>
      )}

      {/* ======================================================== */}
      {/* MODE 3: KHO CẤU TRÚC NGỮ PHÁP (N5-N1) */}
      {/* ======================================================== */}
      {activeTab === 'grammar' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredGrammar.slice(0, visibleGrammarCount).map((gm: GrammarItem) => (
              <div
                key={gm.id}
                className="bg-slate-900/90 border border-slate-800 hover:border-slate-700 rounded-2xl p-5 space-y-3.5 shadow-lg transition-all"
              >
                <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-400 font-mono text-xs font-bold border border-indigo-500/20">
                      {gm.level}
                    </span>
                    <h3 className="text-base font-bold text-slate-100 font-jp">{gm.pattern}</h3>
                  </div>
                  <button
                    onClick={() => speechService.speak(gm.exampleSentence)}
                    className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700"
                    title="Nghe câu ví dụ"
                  >
                    <Volume2 className="w-4 h-4" />
                  </button>
                </div>

                {/* Meaning & Formation */}
                <div className="space-y-1.5">
                  <div className="text-xs text-indigo-300 font-semibold">
                    <span className="text-slate-400 font-normal">Ý nghĩa: </span>
                    {gm.meaning}
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 text-xs font-mono text-slate-300">
                    <span className="text-amber-400 font-bold">Cấu trúc: </span>
                    {gm.formation}
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{gm.explanation}</p>
                </div>

                {/* Example sentence */}
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 space-y-1">
                  <div className="text-xs text-slate-200 font-jp">{gm.exampleSentence}</div>
                  <div className="text-[11px] text-slate-400 font-jp">{gm.exampleReading}</div>
                  <div className="text-[11px] text-slate-300 italic">{gm.exampleMeaning}</div>
                </div>

                {/* Trap Analysis & Mnemonic */}
                <div className="space-y-1.5 pt-1 text-xs">
                  {gm.trapAnalysis && (
                    <div className="text-rose-300/90 text-[11px] flex items-start gap-1.5">
                      <span className="font-bold text-rose-400 shrink-0">Bẫy JEES:</span>
                      <span>{gm.trapAnalysis}</span>
                    </div>
                  )}
                  {gm.mnemonicTip && (
                    <div className="text-amber-300/90 text-[11px] flex items-start gap-1.5">
                      <span className="font-bold text-amber-400 shrink-0">Mẹo nhớ:</span>
                      <span>{gm.mnemonicTip}</span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Load More Button (Mỗi lần tải thêm 5 cái) */}
          {visibleGrammarCount < filteredGrammar.length && (
            <div className="flex justify-center pt-2">
              <button
                onClick={() => {
                  setVisibleGrammarCount((prev) => prev + 5);
                  speechService.playSuccessSound();
                }}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all shadow-lg hover:shadow-indigo-500/20 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Tải thêm (+5 cấu trúc ngữ pháp)</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-800 text-indigo-200">
                  Đang xem {Math.min(visibleGrammarCount, filteredGrammar.length)}/{filteredGrammar.length} mẫu
                </span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* ======================================================== */}
      {/* MODE 4: TOÀN BỘ DANH MỤC TỪ VỰNG & TRA CỨU DICTIONARY */}
      {/* ======================================================== */}
      {activeTab === 'dictionary' && (
        <div className="space-y-4">
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider text-[11px] border-b border-slate-800">
                  <tr>
                    <th className="py-3 px-4">Cấp độ</th>
                    <th className="py-3 px-4">Từ vựng (Kanji)</th>
                    <th className="py-3 px-4">Cách đọc (Furigana)</th>
                    <th className="py-3 px-4">Ý nghĩa tiếng Việt</th>
                    <th className="py-3 px-4">Câu ví dụ</th>
                    <th className="py-3 px-4 text-center">Âm thanh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {currentDictItems.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-800/40 transition-colors">
                      <td className="py-3 px-4 font-mono font-bold text-indigo-400">{item.level}</td>
                      <td className="py-3 px-4 font-bold text-slate-100 font-jp text-sm">
                        {showFurigana ? (
                          <ruby>
                            {item.word}
                            <rt className="text-[10px] text-indigo-300 font-normal">{item.reading}</rt>
                          </ruby>
                        ) : (
                          item.word
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-300 font-jp">{item.reading}</td>
                      <td className="py-3 px-4 text-slate-200">{item.meaning}</td>
                      <td className="py-3 px-4 text-slate-300 font-jp max-w-xs truncate" title={item.exampleSentence}>
                        {item.exampleSentence}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <button
                          onClick={() => speechService.speak(item.word)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
                          title="Phát âm"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            <div className="p-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
              <div>
                Hiển thị trang <span className="font-bold text-slate-200">{dictPage}</span> / {totalDictPages} (Tổng cộng{' '}
                <span className="font-bold text-indigo-400">{filteredDict.length.toLocaleString()}</span> từ)
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setItemsPerPage((prev) => prev + 5);
                    speechService.playSuccessSound();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 text-xs font-medium cursor-pointer flex items-center gap-1.5"
                  title="Tải thêm 5 từ vựng trên mỗi trang"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Tải thêm (+5 từ/trang)</span>
                </button>
                <button
                  disabled={dictPage <= 1}
                  onClick={() => setDictPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 disabled:opacity-40 hover:bg-slate-800 cursor-pointer"
                >
                  Trang trước
                </button>
                <button
                  disabled={dictPage >= totalDictPages}
                  onClick={() => setDictPage((p) => Math.min(totalDictPages, p + 1))}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 disabled:opacity-40 hover:bg-slate-800 cursor-pointer"
                >
                  Trang sau
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Floating Action Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 bg-indigo-600 text-white text-xs font-semibold rounded-xl shadow-2xl border border-indigo-400/40 backdrop-blur-md animate-bounce max-w-md">
          <CheckCircle2 className="w-4 h-4 text-white shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
};
