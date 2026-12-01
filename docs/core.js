(() => {
  "use strict";

  const sections = {
    objective: { title: "行政职业能力测验", short: "行测", minutes: 120 },
    essay: { title: "申论", short: "申论", minutes: 150 }
  };
  const itemList = (bank, section) => section === "objective" ? bank.questions : bank.essay.tasks;
  const charCount = value => [...value.replace(/\s/gu, "")].length;

  function gradeObjective(bank, answers) {
    const answered = bank.questions.filter(question => /^[A-D]$/.test(answers[question.id])).length;
    const correct = bank.questions.filter(question => answers[question.id] === question.answer).length;
    const total = bank.questions.length;
    const scaled = count => Math.round(count * 1000 / total) / 10;
    const modules = bank.modules.map(module => ({
      name: module.name, total: module.to - module.from + 1,
      correct: bank.questions.filter(q => q.id >= module.from && q.id <= module.to && answers[q.id] === q.answer).length
    }));
    return { total, answered, correct, score: scaled(correct), modules };
  }

  function otherAttempts(attempts, paperId, section) {
    return attempts.filter(item => item.paper.id === paperId && item.section === section);
  }

  function makeAttempt(paper, section, now = Date.now()) {
    return {
      id: globalThis.crypto.randomUUID(), paper: { ...paper }, section,
      startedAt: now, deadline: now + sections[section].minutes * 60000,
      submittedAt: null, current: 1, answers: {}, marks: {}, grade: null, consent: false
    };
  }

  function gradeBlankEssay(bank) {
    return {
      kind: "blank", score: 0,
      items: bank.essay.tasks.map(task => ({
        id: task.id, score: 0, max: task.points, feedback: "本题未作答。", criteria: []
      }))
    };
  }
  function essayImages(attempt) {
    return [...new Set([attempt.inkDrafts,attempt.photoDrafts].flatMap(drafts=>
      Object.entries(drafts||{}).filter(([,present])=>present).map(([id])=>id)))];
  }

  function submit(attempt, bank, now = Date.now()) {
    if (attempt.submittedAt !== null) return;
    attempt.submittedAt = Math.min(now, attempt.deadline);
    if (attempt.section === "objective") {
      attempt.grade = gradeObjective(bank, attempt.answers);
    } else if (Object.values(attempt.answers).every(answer => !answer.trim()) && !essayImages(attempt).length) {
      attempt.grade = gradeBlankEssay(bank);
    }
  }

  function normalizeGrade(data, tasks) {
    if (!data || data.kind !== "ai" || !Array.isArray(data.items) || data.items.length !== tasks.length) {
      throw new Error("评分结果不完整");
    }
    const items = tasks.map(task => {
      const item = data.items.find(row => row.id === task.id);
      if (!item || !Number.isFinite(item.score) || item.score < 0 || item.score > task.points ||
          !Array.isArray(item.criteria) || typeof item.feedback !== "string") throw new Error("评分结果格式有误");
      return {
        id: task.id, max: task.points, score: item.score,
        feedback: item.feedback.slice(0, 1000), criteria: item.criteria.map(criterion => ({
          label: String(criterion.label).slice(0, 100),
          score: Number(criterion.score), max: Number(criterion.max),
          reason: String(criterion.reason).slice(0, 300), evidence: String(criterion.evidence || "").slice(0, 150)
        }))
      };
    });
    if (items.some(item => item.criteria.some(c => !Number.isFinite(c.score) || !Number.isFinite(c.max) ||
            c.score < 0 || c.score > c.max) ||
        (item.criteria.length > 0 && Math.abs(item.score - item.criteria.reduce((sum, c) => sum + c.score, 0)) > 0.01))) {
      throw new Error("评分结果与分项得分不一致");
    }
    return { kind: "ai", items, score: Math.round(items.reduce((sum, item) => sum + item.score, 0) * 10) / 10 };
  }

  globalThis.XiangExam = { sections, itemList, charCount, gradeObjective, makeAttempt, submit, otherAttempts, normalizeGrade, essayImages };
})();
