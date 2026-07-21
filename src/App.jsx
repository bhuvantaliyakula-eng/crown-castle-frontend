import { useState, useRef } from "react";
import * as mammoth from "mammoth";

const LAMBDA_URL = import.meta.env.VITE_API_URL || "https://mw7hnf4abfgct3shcnevmsi3ie0ujdoq.lambda-url.us-east-2.on.aws/";

const DEFAULT_TERMS = [
  "indemnification","termination for convenience","limitation of liability",
  "force majeure","governing law","arbitration","intellectual property",
  "confidentiality","assignment","material breach",
];

const TERM_COLORS = [
  "#FDE68A","#FCD34D","#FCA5A5","#86EFAC",
  "#93C5FD","#C4B5FD","#F9A8D4","#6EE7B7","#FDE68A","#A5B4FC",
];

export default function App() {
  const [terms, setTerms]               = useState([...DEFAULT_TERMS]);
  const [newTerm, setNewTerm]           = useState("");
  const [docText, setDocText]           = useState("");
  const [fileName, setFileName]         = useState("");
  const [matches, setMatches]           = useState([]);
  const [termCounts, setTermCounts]     = useState({});
  const [verdicts, setVerdicts]         = useState({});
  const [isAnalyzing, setIsAnalyzing]   = useState(false);
  const [progress, setProgress]         = useState(0);
  const [progressLabel, setProgressLabel] = useState("");
  const [currentMatch, setCurrentMatch] = useState(0);
  const [scanned, setScanned]           = useState(false);
  const [analysisComplete, setAnalysisComplete] = useState(false);
  const [loading, setLoading]           = useState(false);
  const fileInputRef = useRef();
  const sessionId    = useRef("cc-" + Date.now());
  const stopRef      = useRef(false);

  // ── File handling ──────────────────────────────────────────────
  const handleFile = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const ext = file.name.split(".").pop().toLowerCase();
    setLoading(true);
    try {
      let text = "";
      if (ext === "docx" || ext === "doc") {
        const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
        text = result.value;
      } else if (ext === "pdf") {
        text = await readPDF(file);
      } else if (ext === "txt") {
        text = await file.text();
      } else {
        alert("Please upload a PDF, Word (.docx), or text file.");
        setLoading(false);
        return;
      }
      setDocText(text); setFileName(file.name);
      setMatches([]); setVerdicts({}); setScanned(false); setAnalysisComplete(false);
    } catch (err) {
      alert("Error reading file: " + err.message);
    }
    setLoading(false);
  };

  const readPDF = async (file) => {
    // Dynamically load PDF.js from CDN
    if (!window.pdfjsLib) {
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
        script.onload = resolve;
        script.onerror = reject;
        document.head.appendChild(script);
      });
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    }
    const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    let text = "";
    for (let i = 1; i <= pdf.numPages; i++) {
      const page    = await pdf.getPage(i);
      const content = await page.getTextContent();
      text += content.items.map(item => item.str).join(" ") + "\n\n";
    }
    return text;
  };

  const removeFile = () => {
    setDocText(""); setFileName(""); setMatches([]);
    setTermCounts({}); setVerdicts({}); setScanned(false); setAnalysisComplete(false);
    fileInputRef.current.value = "";
  };

  // ── Terms ──────────────────────────────────────────────────────
  const addTerm = () => {
    const val = newTerm.trim();
    if (!val || terms.map(t => t.toLowerCase()).includes(val.toLowerCase())) return;
    setTerms([...terms, val]); setNewTerm("");
  };
  const removeTerm = (i) => setTerms(terms.filter((_, idx) => idx !== i));
  const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // ── Scan ───────────────────────────────────────────────────────
  const runScan = () => {
    if (!docText || !terms.length) return;
    const newMatches = []; const counts = {};
    [...terms].sort((a, b) => b.length - a.length).forEach(term => {
      const regex = new RegExp(escapeRegex(term), "gi");
      let m; let count = 0;
      while ((m = regex.exec(docText)) !== null) {
        count++;
        const start = Math.max(0, m.index - 300);
        const end   = Math.min(docText.length, m.index + m[0].length + 300);
        newMatches.push({ id: `match-${newMatches.length}`, term, context: docText.substring(start, end), matchIndex: m.index });
      }
      counts[term] = count;
    });
    setMatches(newMatches); setTermCounts(counts); setVerdicts({});
    setScanned(true); setAnalysisComplete(false); setCurrentMatch(0);
  };

  // ── AI Analysis ────────────────────────────────────────────────
  const sendToAgent = async () => {
    if (!matches.length || isAnalyzing) return;
    setIsAnalyzing(true); setProgress(0); setAnalysisComplete(false);
    stopRef.current = false;
    const newVerdicts = {};
    for (let i = 0; i < matches.length; i++) {
      if (stopRef.current) break;
      const match = matches[i];
      setProgress(Math.round((i / matches.length) * 100));
      setProgressLabel(`Reviewing clause ${i + 1} of ${matches.length}`);
      try {
        const res  = await fetch(LAMBDA_URL, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clause: match.context, term: match.term, session_id: sessionId.current }),
        });
        const data = await res.json();
        newVerdicts[match.id] = data.success ? data.verdict
          : { verdict: "Flag for Review", confidence: "Low", reason: "Analysis failed.", recommendation: "Review manually." };
      } catch {
        newVerdicts[match.id] = { verdict: "Flag for Review", confidence: "Low", reason: "Could not reach analysis service.", recommendation: "Review manually." };
      }
      setVerdicts({ ...newVerdicts });
    }
    setProgress(stopRef.current ? progress : 100);
    setProgressLabel(stopRef.current ? "Review stopped" : "Review complete");
    setIsAnalyzing(false);
    if (!stopRef.current) setAnalysisComplete(true);
  };

  // ── Export ─────────────────────────────────────────────────────
  const exportReport = () => {
    const all = Object.values(verdicts);
    const lines = [
      "CROWN CASTLE — CONTRACT REVIEW REPORT",
      "======================================",
      `Date: ${new Date().toLocaleString()}`,
      `Document: ${fileName}`,
      "",
      "EXECUTIVE SUMMARY",
      `Total flagged clauses: ${matches.length}`,
      `Reviewed by AI:        ${all.length}`,
      `Clear:                 ${all.filter(v => v.verdict === "Clear").length}`,
      `Requires Review:       ${all.filter(v => v.verdict === "Flag for Review").length}`,
      `Escalate to Legal:     ${all.filter(v => v.verdict === "Escalate to Legal").length}`,
      "",
      "CLAUSE-BY-CLAUSE ANALYSIS",
      ...matches.map(m => {
        const v = verdicts[m.id];
        if (!v) return `  [PENDING] ${m.term}`;
        return `  [${v.verdict.toUpperCase()}] ${m.term}\n    Finding: ${v.reason}\n    Action: ${v.recommendation}`;
      }),
      "",
      "OVERALL RECOMMENDATION",
      all.some(v => v.verdict === "Escalate to Legal")
        ? "ESCALATE — Requires immediate review by Legal counsel."
        : all.some(v => v.verdict === "Flag for Review")
        ? "REVIEW REQUIRED — Clauses require attention before signing."
        : all.length > 0 ? "APPROVED — All reviewed clauses appear standard."
        : "INCOMPLETE — AI review has not been completed.",
    ];
    const a = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain" })),
      download: `CrownCastle_ContractReview_${Date.now()}.txt`,
    });
    a.click(); URL.revokeObjectURL(a.href);
  };

  // ── Derived ────────────────────────────────────────────────────
  const ov = (() => {
    const all = Object.values(verdicts);
    if (!all.length) return null;
    if (all.some(v => v.verdict === "Escalate to Legal")) return { label: "Escalate to Legal Counsel", cls: "escalate", icon: "⚠", desc: "Immediate legal review required" };
    if (all.some(v => v.verdict === "Flag for Review"))   return { label: "Review Required", cls: "flag", icon: "!", desc: "Clauses require attention before signing" };
    return { label: "Approved to Proceed", cls: "clear", icon: "✓", desc: "All reviewed clauses appear standard" };
  })();

  const clearCount = Object.values(verdicts).filter(v => v.verdict === "Clear").length;
  const flagCount  = Object.values(verdicts).filter(v => v.verdict !== "Clear").length;

  // ── Highlighted doc renderer ────────────────────────────────────
  const renderHighlighted = () => {
    if (!matches.length) return docText.split("\n").map((line, i) => <p key={i} style={{ marginBottom: "0.75rem" }}>{line || "\u00A0"}</p>);
    const parts = []; let lastIndex = 0;
    [...matches].sort((a, b) => a.matchIndex - b.matchIndex).forEach((m, i) => {
      const color     = TERM_COLORS[terms.indexOf(m.term) % TERM_COLORS.length];
      const v         = verdicts[m.id];
      const underline = v ? (v.verdict === "Clear" ? "2px solid #16A34A" : v.verdict === "Escalate to Legal" ? "2px solid #DC2626" : "2px solid #D97706") : "none";
      if (m.matchIndex > lastIndex) parts.push(<span key={`t${i}`}>{docText.substring(lastIndex, m.matchIndex)}</span>);
      parts.push(
        <mark key={m.id} onClick={() => setCurrentMatch(matches.indexOf(m))}
          style={{ background: color, borderRadius: 2, padding: "1px 3px", fontWeight: 600, cursor: "pointer", borderBottom: underline, outline: currentMatch === matches.indexOf(m) ? "2px solid #5A6771" : "none" }}>
          {docText.substring(m.matchIndex, m.matchIndex + m.term.length)}
        </mark>
      );
      lastIndex = m.matchIndex + m.term.length;
    });
    if (lastIndex < docText.length) parts.push(<span key="end">{docText.substring(lastIndex)}</span>);
    return <div style={{ whiteSpace: "pre-wrap" }}>{parts}</div>;
  };

  // ── Styles ─────────────────────────────────────────────────────
  const S = {
    sectionLabel: { fontSize: 10, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "#9CA3AF", marginBottom: 10, display: "block" },
    panel: { background: "#FFFFFF", borderRight: "1px solid #E2E4E9", display: "flex", flexDirection: "column", overflow: "hidden" },
    verdictBg: (cls) => ({ background: cls === "clear" ? "#F0FDF4" : cls === "escalate" ? "#FEF2F2" : "#FFFBEB" }),
    verdictBorder: (cls) => ({ borderLeft: `3px solid ${cls === "clear" ? "#16A34A" : cls === "escalate" ? "#DC2626" : "#D97706"}` }),
    verdictColor: (cls) => ({ color: cls === "clear" ? "#15803D" : cls === "escalate" ? "#B91C1C" : "#B45309" }),
  };

  // ── Render ─────────────────────────────────────────────────────
  return (
    <div style={{ fontFamily: "'Helvetica Neue', Arial, sans-serif", background: "#F4F5F7", height: "100vh", color: "#1A1F2E", display: "flex", flexDirection: "column", overflow: "hidden" }}>

      {/* ACCENT BAR */}
      <div style={{ background: "#5A6771", height: 3, flexShrink: 0 }} />

      {/* HEADER */}
      <header style={{ background: "#FFFFFF", borderBottom: "1px solid #E2E4E9", padding: "0 1.5rem", height: 60, display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ width: 34, height: 34, background: "#5A6771", borderRadius: 5, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                <path d="M3 14V8L6 10L10 5L14 10L17 8V14H3Z" fill="white" strokeLinejoin="round"/>
                <rect x="3" y="14" width="14" height="2.5" rx="0.5" fill="white"/>
              </svg>
            </div>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: "#1A1F2E", letterSpacing: "-0.01em", lineHeight: 1 }}>Crown Castle</div>
              <div style={{ fontSize: 10, color: "#5A6771", letterSpacing: "0.06em", textTransform: "uppercase", fontWeight: 500, marginTop: 2 }}>Legal Document Review</div>
            </div>
          </div>
          <div style={{ width: 1, height: 28, background: "#E2E4E9" }} />
          <span style={{ fontSize: 12, color: "#8B909A" }}>Contract Redline Analysis</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {scanned && analysisComplete && (
            <button onClick={exportReport} style={{ display: "flex", alignItems: "center", gap: 6, background: "transparent", border: "1px solid #D1D4DB", borderRadius: 5, padding: "6px 14px", fontSize: 12, fontWeight: 500, cursor: "pointer", color: "#3D4451", fontFamily: "inherit" }}>
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M6 1v7M3 5l3 3 3-3M1 10h10" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>
              Export Report
            </button>
          )}
          <div style={{ fontSize: 11, color: "#9CA3AF", background: "#F4F5F7", border: "1px solid #E2E4E9", borderRadius: 4, padding: "4px 10px", letterSpacing: "0.04em" }}>AI-POWERED</div>
        </div>
      </header>

      {/* BODY — fills remaining height, scrolls if too small */}
      <div style={{ flex: 1, display: "flex", overflow: "auto" }}>
        <div style={{ display: "flex", minWidth: 960, width: "100%", minHeight: "100%" }}>

          {/* LEFT PANEL */}
          <aside style={{ ...S.panel, width: 280, flexShrink: 0 }}>

            {/* SCAN BUTTON — at the top */}
            <div style={{ padding: "1rem 1.25rem", borderBottom: "1px solid #F0F1F3" }}>
              <button onClick={runScan} disabled={!docText || !terms.length}
                style={{ width: "100%", background: !docText || !terms.length ? "#F0F1F3" : "#5A6771", color: !docText || !terms.length ? "#9CA3AF" : "white", border: "none", borderRadius: 6, padding: "11px", fontSize: 13, fontWeight: 600, cursor: !docText || !terms.length ? "not-allowed" : "pointer", fontFamily: "inherit", letterSpacing: "0.01em" }}>
                {loading ? "Reading document..." : "Scan Document"}
              </button>
            </div>

            {/* Results summary */}
            {scanned && (
              <div style={{ padding: "1rem 1.25rem", borderBottom: "1px solid #F0F1F3" }}>
                <span style={S.sectionLabel}>Results</span>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  {[["Matches", matches.length, "#1A1F2E"], ["Terms Hit", Object.values(termCounts).filter(c=>c>0).length, "#1A1F2E"], ["Approved", clearCount, "#16A34A"], ["Flagged", flagCount, "#DC2626"]].map(([l,n,c]) => (
                    <div key={l} style={{ background: "#FAFBFC", border: "1px solid #F0F1F3", borderRadius: 5, padding: "8px 10px" }}>
                      <div style={{ fontSize: 18, fontWeight: 700, color: c, lineHeight: 1, marginBottom: 2 }}>{n}</div>
                      <div style={{ fontSize: 10, color: "#9CA3AF", textTransform: "uppercase", letterSpacing: "0.05em", fontWeight: 500 }}>{l}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Upload */}
            <div style={{ padding: "1rem 1.25rem", borderBottom: "1px solid #F0F1F3" }}>
              <span style={S.sectionLabel}>Document</span>
              {!fileName ? (
                <div onClick={() => fileInputRef.current.click()}
                  style={{ border: "1.5px dashed #D1D4DB", borderRadius: 6, padding: "1rem", textAlign: "center", cursor: "pointer", background: "#FAFBFC" }}
                  onMouseEnter={e => { e.currentTarget.style.borderColor = "#5A6771"; e.currentTarget.style.background = "#F4F5F7"; }}
                  onMouseLeave={e => { e.currentTarget.style.borderColor = "#D1D4DB"; e.currentTarget.style.background = "#FAFBFC"; }}>
                  <svg width="26" height="26" viewBox="0 0 26 26" fill="none" style={{ margin: "0 auto 6px", display: "block" }}>
                    <rect x="3" y="1" width="20" height="24" rx="2" stroke="#9CA3AF" strokeWidth="1.5"/>
                    <path d="M8 13h10M8 17h6M8 9h6" stroke="#9CA3AF" strokeWidth="1.3" strokeLinecap="round"/>
                  </svg>
                  <p style={{ fontSize: 12, color: "#6B7280", lineHeight: 1.5, margin: 0 }}>
                    <span style={{ color: "#5A6771", fontWeight: 600 }}>Click to upload</span><br />
                    PDF, Word, or TXT
                  </p>
                  <input ref={fileInputRef} type="file" accept=".docx,.doc,.pdf,.txt" onChange={handleFile} style={{ display: "none" }} />
                </div>
              ) : (
                <div style={{ display: "flex", alignItems: "center", gap: 8, background: "#F4F5F7", border: "1px solid #E2E4E9", borderRadius: 6, padding: "8px 10px" }}>
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><rect x="2" y="1" width="10" height="12" rx="1.5" stroke="#5A6771" strokeWidth="1.2"/><path d="M4 5h6M4 7h6M4 9h3" stroke="#5A6771" strokeWidth="1.2" strokeLinecap="round"/></svg>
                  <span style={{ flex: 1, fontSize: 12, fontWeight: 500, color: "#1A1F2E", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{fileName}</span>
                  <button onClick={removeFile} style={{ background: "none", border: "none", cursor: "pointer", color: "#9CA3AF", fontSize: 16, padding: 0, lineHeight: 1 }}>×</button>
                </div>
              )}
            </div>

            {/* Terms */}
            <div style={{ padding: "1rem 1.25rem", flex: 1, overflow: "hidden", display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                <span style={{ ...S.sectionLabel, margin: 0 }}>Redline Terms</span>
                <span style={{ fontSize: 11, color: "#9CA3AF" }}>{terms.length}</span>
              </div>
              <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 4, marginBottom: 10 }}>
                {terms.map((t, i) => (
                  <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 10px", borderRadius: 5, background: "#FAFBFC", border: "1px solid #F0F1F3" }}>
                    <div style={{ width: 8, height: 8, borderRadius: 2, background: TERM_COLORS[i % TERM_COLORS.length], flexShrink: 0, border: "1px solid rgba(0,0,0,0.08)" }} />
                    <span style={{ flex: 1, fontSize: 12, color: "#374151", fontWeight: 450 }}>{t}</span>
                    {termCounts[t] > 0 && <span style={{ fontSize: 10, fontWeight: 600, color: "#5A6771", background: "#EEF0F3", borderRadius: 3, padding: "1px 5px" }}>{termCounts[t]}</span>}
                    <button onClick={() => removeTerm(i)} style={{ background: "none", border: "none", cursor: "pointer", color: "#C4C9D4", fontSize: 14, padding: 0, lineHeight: 1 }}
                      onMouseEnter={e => e.currentTarget.style.color = "#DC2626"}
                      onMouseLeave={e => e.currentTarget.style.color = "#C4C9D4"}>×</button>
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <input value={newTerm} onChange={e => setNewTerm(e.target.value)} onKeyDown={e => e.key === "Enter" && addTerm()}
                  placeholder="Add term or phrase..." style={{ flex: 1, border: "1px solid #D1D4DB", borderRadius: 5, padding: "7px 10px", fontSize: 12, fontFamily: "inherit", outline: "none", background: "#FAFBFC", color: "#1A1F2E" }}
                  onFocus={e => e.target.style.borderColor = "#5A6771"}
                  onBlur={e => e.target.style.borderColor = "#D1D4DB"} />
                <button onClick={addTerm} style={{ background: "#5A6771", color: "white", border: "none", borderRadius: 5, padding: "7px 12px", fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: "inherit" }}>Add</button>
              </div>
            </div>
          </aside>

          {/* MAIN VIEWER */}
          <main style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", background: "#F4F5F7" }}>
            {scanned && (
              <div style={{ background: "#FFFFFF", borderBottom: "1px solid #E2E4E9", padding: "8px 1.5rem", display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                <span style={{ fontSize: 11, color: "#9CA3AF", fontWeight: 500, textTransform: "uppercase", letterSpacing: "0.05em" }}>Navigate</span>
                {[["↑", () => setCurrentMatch(m => Math.max(0, m-1))], ["↓", () => setCurrentMatch(m => Math.min(matches.length-1, m+1))]].map(([label, fn]) => (
                  <button key={label} onClick={fn} style={{ background: "#FAFBFC", border: "1px solid #E2E4E9", borderRadius: 4, padding: "4px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", color: "#374151" }}>{label}</button>
                ))}
                <span style={{ fontSize: 12, fontWeight: 600, color: "#5A6771", background: "#EEF0F3", padding: "4px 10px", borderRadius: 4 }}>
                  {matches.length > 0 ? `${currentMatch + 1} / ${matches.length}` : "0 matches"}
                </span>
              </div>
            )}
            <div style={{ flex: 1, overflowY: "auto", padding: "1.5rem 2rem" }}>
              {!docText ? (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", gap: 14, color: "#9CA3AF", textAlign: "center" }}>
                  <div style={{ width: 60, height: 60, background: "#E2E4E9", borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <svg width="30" height="30" viewBox="0 0 30 30" fill="none"><rect x="4" y="2" width="22" height="26" rx="2" stroke="#9CA3AF" strokeWidth="1.5"/><path d="M9 12h12M9 17h12M9 22h7" stroke="#9CA3AF" strokeWidth="1.5" strokeLinecap="round"/></svg>
                  </div>
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 600, color: "#374151", marginBottom: 4 }}>No document loaded</div>
                    <div style={{ fontSize: 13, maxWidth: 280, lineHeight: 1.6 }}>Upload a contract, configure your redline terms, then click Scan Document.</div>
                  </div>
                </div>
              ) : (
                <div style={{ background: "#FFFFFF", border: "1px solid #E2E4E9", borderRadius: 8, padding: "2.5rem 3rem", maxWidth: 820, margin: "0 auto", boxShadow: "0 1px 3px rgba(0,0,0,0.06)", lineHeight: 1.85, fontSize: 14, color: "#1A1F2E", fontFamily: "Georgia, serif" }}>
                  {renderHighlighted()}
                </div>
              )}
            </div>
          </main>

          {/* RIGHT AI PANEL */}
          <aside style={{ ...S.panel, width: 340, flexShrink: 0, borderRight: "none", borderLeft: "1px solid #E2E4E9" }}>
            <div style={{ padding: "1rem 1.25rem", borderBottom: "1px solid #F0F1F3" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 2 }}>
                <div style={{ width: 6, height: 6, borderRadius: "50%", background: "#6B2D8B" }} />
                <span style={{ fontSize: 12, fontWeight: 700, color: "#1A1F2E", letterSpacing: "0.02em", textTransform: "uppercase" }}>AI Legal Review</span>
              </div>
              <div style={{ fontSize: 11, color: "#9CA3AF" }}>Powered by Lyzr Studio</div>
            </div>

            {/* Submit / Stop buttons */}
            <div style={{ padding: "1rem 1.25rem", borderBottom: "1px solid #F0F1F3", background: "#FAFBFC" }}>
              <button onClick={sendToAgent} disabled={!scanned || !matches.length || isAnalyzing}
                style={{ width: "100%", background: !scanned || !matches.length ? "#F0F1F3" : isAnalyzing ? "#4A5568" : "#6B2D8B", color: !scanned || !matches.length ? "#9CA3AF" : "white", border: "none", borderRadius: 6, padding: "11px", fontSize: 13, fontWeight: 600, cursor: !scanned || !matches.length || isAnalyzing ? "not-allowed" : "pointer", fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
                {isAnalyzing ? (
                  <><span style={{ width: 12, height: 12, border: "2px solid rgba(255,255,255,0.3)", borderTop: "2px solid white", borderRadius: "50%", display: "inline-block", animation: "spin 0.8s linear infinite" }} />Reviewing clauses...</>
                ) : (
                  <><svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M1 7h12M8 3l5 4-5 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>Submit for AI Review</>
                )}
              </button>

              {isAnalyzing && (
                <button onClick={() => { stopRef.current = true; }}
                  style={{ width: "100%", background: "transparent", border: "1px solid #DC2626", borderRadius: 6, padding: "8px", fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: "inherit", color: "#DC2626", marginTop: 8 }}>
                  Stop Review
                </button>
              )}

              {(isAnalyzing || analysisComplete || scanned) && (
                <div style={{ marginTop: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                    <span style={{ fontSize: 11, color: "#6B7280" }}>
                      {isAnalyzing ? progressLabel : analysisComplete ? "Review complete" : `${matches.length} clause${matches.length !== 1 ? "s" : ""} ready`}
                    </span>
                    {isAnalyzing && <span style={{ fontSize: 11, color: "#6B2D8B", fontWeight: 600 }}>{progress}%</span>}
                  </div>
                  <div style={{ height: 3, background: "#F0F1F3", borderRadius: 2, overflow: "hidden" }}>
                    <div style={{ height: 3, background: analysisComplete ? "#16A34A" : "#6B2D8B", borderRadius: 2, width: `${progress}%`, transition: "width 0.3s" }} />
                  </div>
                </div>
              )}
            </div>

            {/* Results */}
            <div style={{ flex: 1, overflowY: "auto", padding: "1rem" }}>
              {!scanned ? (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", gap: 10, padding: "2rem 1rem", textAlign: "center", color: "#9CA3AF" }}>
                  <div style={{ width: 44, height: 44, background: "#F4F5F7", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <svg width="22" height="22" viewBox="0 0 22 22" fill="none"><circle cx="11" cy="11" r="8" stroke="#D1D4DB" strokeWidth="1.5"/><path d="M11 7v5l3 3" stroke="#D1D4DB" strokeWidth="1.5" strokeLinecap="round"/></svg>
                  </div>
                  <p style={{ fontSize: 12, lineHeight: 1.6, maxWidth: 220 }}>Scan a document then submit for AI review to analyze all flagged clauses.</p>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {ov && (
                    <div style={{ border: `1.5px solid ${ov.cls === "clear" ? "#BBF7D0" : ov.cls === "escalate" ? "#FECACA" : "#FDE68A"}`, borderRadius: 8, padding: "12px 14px", ...S.verdictBg(ov.cls), marginBottom: 4 }}>
                      <div style={{ fontSize: 10, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.08em", color: "#9CA3AF", marginBottom: 6 }}>Overall Verdict</div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <div style={{ width: 28, height: 28, borderRadius: 6, background: ov.cls === "clear" ? "#16A34A" : ov.cls === "escalate" ? "#DC2626" : "#D97706", display: "flex", alignItems: "center", justifyContent: "center", color: "white", fontSize: 14, fontWeight: 700, flexShrink: 0 }}>{ov.icon}</div>
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 700, ...S.verdictColor(ov.cls) }}>{ov.label}</div>
                          <div style={{ fontSize: 11, color: "#6B7280", marginTop: 1 }}>{ov.desc}</div>
                        </div>
                      </div>
                    </div>
                  )}
                  {matches.map((m, i) => {
                    const v     = verdicts[m.id];
                    const color = TERM_COLORS[terms.indexOf(m.term) % TERM_COLORS.length];
                    const cls   = v ? (v.verdict === "Clear" ? "clear" : v.verdict === "Escalate to Legal" ? "escalate" : "flag") : null;
                    return (
                      <div key={m.id} style={{ border: "1px solid #E2E4E9", borderRadius: 7, overflow: "hidden", background: "#FAFBFC" }}>
                        <div onClick={() => setCurrentMatch(i)} style={{ padding: "8px 12px", display: "flex", alignItems: "center", gap: 8, cursor: "pointer", borderBottom: "1px solid #F0F1F3", background: "#FFFFFF" }}
                          onMouseEnter={e => e.currentTarget.style.background = "#F4F5F7"}
                          onMouseLeave={e => e.currentTarget.style.background = "#FFFFFF"}>
                          <div style={{ width: 8, height: 8, borderRadius: 2, background: color, flexShrink: 0, border: "1px solid rgba(0,0,0,0.08)" }} />
                          <span style={{ fontSize: 12, fontWeight: 600, flex: 1, color: "#1A1F2E" }}>{m.term}</span>
                          <span style={{ fontSize: 10, color: "#9CA3AF", background: "#F0F1F3", padding: "1px 5px", borderRadius: 3 }}>#{i+1}</span>
                        </div>
                        <div style={{ padding: "10px 12px" }}>
                          {!v ? (
                            isAnalyzing
                              ? <div style={{ display: "flex", alignItems: "center", gap: 8 }}><span style={{ width: 12, height: 12, border: "2px solid #D1D4DB", borderTop: "2px solid #6B2D8B", borderRadius: "50%", display: "inline-block", animation: "spin 0.8s linear infinite", flexShrink: 0 }} /><span style={{ fontSize: 11, color: "#9CA3AF" }}>Analyzing...</span></div>
                              : <span style={{ fontSize: 11, color: "#C4C9D4", fontStyle: "italic" }}>Pending review</span>
                          ) : (
                            <div style={{ ...S.verdictBg(cls), ...S.verdictBorder(cls), borderRadius: 6, padding: "8px 10px" }}>
                              <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", ...S.verdictColor(cls), marginBottom: 4 }}>{v.verdict}</div>
                              <div style={{ fontSize: 11, lineHeight: 1.5, color: "#374151", marginBottom: 4 }}>{v.reason}</div>
                              <div style={{ fontSize: 10, color: "#6B7280", fontStyle: "italic", lineHeight: 1.4 }}>{v.recommendation}</div>
                              <div style={{ fontSize: 10, color: "#9CA3AF", marginTop: 4 }}>Confidence: {v.confidence}</div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>

      <style>{`@keyframes spin { to { transform: rotate(360deg); } } * { box-sizing: border-box; } ::-webkit-scrollbar { width: 5px; height: 5px; } ::-webkit-scrollbar-track { background: transparent; } ::-webkit-scrollbar-thumb { background: #D1D4DB; border-radius: 3px; }`}</style>
    </div>
  );
}
