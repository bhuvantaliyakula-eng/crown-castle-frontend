import { useState, useRef } from "react";
import * as mammoth from "mammoth";

const LAMBDA_URL = import.meta.env.VITE_API_URL || "https://mw7hnf4abfgct3shcnevmsi3ie0ujdoq.lambda-url.us-east-2.on.aws/";

const DEFAULT_TERMS = [
  "indemnification",
  "termination for convenience",
  "limitation of liability",
  "force majeure",
  "governing law",
  "arbitration",
  "intellectual property",
  "confidentiality",
  "assignment",
  "material breach",
];

const COLORS = [
  "#FEF08A","#FED7AA","#FECACA","#BBF7D0",
  "#BAE6FD","#DDD6FE","#FBCFE8","#E9D5FF",
  "#FDE68A","#A7F3D0",
];

export default function App() {
  const [terms, setTerms] = useState([...DEFAULT_TERMS]);
  const [newTerm, setNewTerm] = useState("");
  const [docText, setDocText] = useState("");
  const [fileName, setFileName] = useState("");
  const [matches, setMatches] = useState([]);
  const [termCounts, setTermCounts] = useState({});
  const [verdicts, setVerdicts] = useState({});
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState("");
  const [currentMatch, setCurrentMatch] = useState(0);
  const [scanned, setScanned] = useState(false);
  const [analysisComplete, setAnalysisComplete] = useState(false);
  const fileInputRef = useRef();
  const sessionId = useRef("cc-" + Date.now());

  const handleFile = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const ext = file.name.split(".").pop().toLowerCase();
    try {
      let text = "";
      if (ext === "docx" || ext === "doc") {
        const buf = await file.arrayBuffer();
        const result = await mammoth.extractRawText({ arrayBuffer: buf });
        text = result.value;
      } else {
        alert("Please upload a PDF or Word document.");
        return;
      }
      setDocText(text);
      setFileName(file.name);
      setMatches([]);
      setVerdicts({});
      setScanned(false);
      setAnalysisComplete(false);
    } catch (err) {
      alert("Error reading file.");
    }
  };

  const removeFile = () => {
    setDocText(""); setFileName(""); setMatches([]);
    setTermCounts({}); setVerdicts({}); setScanned(false);
    setAnalysisComplete(false);
    fileInputRef.current.value = "";
  };

  const addTerm = () => {
    const val = newTerm.trim();
    if (!val) return;
    if (terms.map(t => t.toLowerCase()).includes(val.toLowerCase())) return;
    setTerms([...terms, val]);
    setNewTerm("");
  };

  const removeTerm = (i) => setTerms(terms.filter((_, idx) => idx !== i));

  const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const runScan = () => {
    if (!docText || !terms.length) return;
    const newMatches = [];
    const counts = {};
    const sorted = [...terms].sort((a, b) => b.length - a.length);
    sorted.forEach(term => {
      const regex = new RegExp(escapeRegex(term), "gi");
      let match;
      let count = 0;
      while ((match = regex.exec(docText)) !== null) {
        count++;
        const start = Math.max(0, match.index - 300);
        const end = Math.min(docText.length, match.index + match[0].length + 300);
        newMatches.push({
          id: `match-${newMatches.length}`,
          term,
          context: docText.substring(start, end),
          matchIndex: match.index,
        });
      }
      counts[term] = count;
    });
    setMatches(newMatches);
    setTermCounts(counts);
    setVerdicts({});
    setScanned(true);
    setAnalysisComplete(false);
    setCurrentMatch(0);
  };

  const sendToAgent = async () => {
    if (!matches.length || isAnalyzing) return;
    setIsAnalyzing(true);
    setProgress(0);
    setAnalysisComplete(false);
    const newVerdicts = {};
    for (let i = 0; i < matches.length; i++) {
      const match = matches[i];
      setProgress(Math.round((i / matches.length) * 100));
      setProgressLabel(`Analyzing clause ${i + 1} of ${matches.length}...`);
      try {
        const res = await fetch(LAMBDA_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clause: match.context,
            term: match.term,
            session_id: sessionId.current,
          }),
        });
        const data = await res.json();
        if (data.success) newVerdicts[match.id] = data.verdict;
        else newVerdicts[match.id] = { verdict: "Flag for Review", confidence: "Low", reason: "Analysis failed.", recommendation: "Review manually." };
      } catch {
        newVerdicts[match.id] = { verdict: "Flag for Review", confidence: "Low", reason: "Could not reach the analysis server.", recommendation: "Review manually." };
      }
      setVerdicts({ ...newVerdicts });
    }
    setProgress(100);
    setProgressLabel("Analysis complete.");
    setIsAnalyzing(false);
    setAnalysisComplete(true);
  };

  const exportReport = () => {
    const all = Object.values(verdicts);
    const lines = [
      "CROWN CASTLE — AI-POWERED LEGAL DOCUMENT REVIEW REPORT",
      "=======================================================",
      `Generated: ${new Date().toLocaleString()}`,
      "",
      "SUMMARY",
      `Total matches:   ${matches.length}`,
      `Analyzed by AI:  ${all.length}`,
      `Clear:           ${all.filter(v => v.verdict === "Clear").length}`,
      `Flag for Review: ${all.filter(v => v.verdict === "Flag for Review").length}`,
      `Escalate:        ${all.filter(v => v.verdict === "Escalate to Legal").length}`,
      "",
      "TERM BREAKDOWN",
      ...terms.map(t => `  ${t}: ${termCounts[t] || 0} occurrence${termCounts[t] !== 1 ? "s" : ""}`),
      "",
      "AI VERDICTS",
      ...matches.map(m => {
        const v = verdicts[m.id];
        if (!v) return `  [NOT ANALYZED] ${m.term}`;
        return `  [${v.verdict.toUpperCase()}] ${m.term}\n    Reason: ${v.reason}\n    Action: ${v.recommendation}`;
      }),
      "",
      "OVERALL STATUS",
      all.some(v => v.verdict === "Escalate to Legal") ? "ESCALATE — Requires immediate legal review."
        : all.some(v => v.verdict === "Flag for Review") ? "FLAGGED — Requires human review before signing."
        : all.length > 0 ? "CLEAR — All analyzed clauses appear acceptable."
        : "NOT ANALYZED — Run AI analysis before finalizing.",
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/plain" });
    const a = Object.assign(document.createElement("a"), {
      href: URL.createObjectURL(blob),
      download: `crown_castle_review_${Date.now()}.txt`,
    });
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const overallVerdict = () => {
    const all = Object.values(verdicts);
    if (!all.length) return null;
    if (all.some(v => v.verdict === "Escalate to Legal")) return { label: "Escalate to Legal", cls: "escalate", icon: "⚠" };
    if (all.some(v => v.verdict === "Flag for Review")) return { label: "Flagged for Review", cls: "flag", icon: "⚡" };
    return { label: "Clear", cls: "clear", icon: "✓" };
  };

  const ov = overallVerdict();
  const clearCount = Object.values(verdicts).filter(v => v.verdict === "Clear").length;
  const flagCount  = Object.values(verdicts).filter(v => v.verdict !== "Clear").length;

  return (
    <div style={{ fontFamily: "Inter, sans-serif", background: "#F8F6F1", minHeight: "100vh", color: "#0A1628" }}>
      {/* HEADER */}
      <header style={{ background: "#0A1628", borderBottom: "2px solid #C8973A", height: 60, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 2rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ width: 32, height: 32, background: "#C8973A", borderRadius: 4, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none"><rect x="2" y="2" width="14" height="14" rx="2" stroke="white" strokeWidth="1.5"/><path d="M5 9h8M5 6h8M5 12h5" stroke="white" strokeWidth="1.5" strokeLinecap="round"/></svg>
          </div>
          <div>
            <div style={{ fontFamily: "Georgia, serif", fontSize: 16, color: "white", letterSpacing: "0.02em" }}>Crown Castle</div>
            <div style={{ fontSize: 10, color: "#C8973A", letterSpacing: "0.08em", textTransform: "uppercase", fontWeight: 600 }}>Legal Document Review</div>
          </div>
        </div>
        <div style={{ fontSize: 12, color: "rgba(255,255,255,0.4)", letterSpacing: "0.04em" }}>PROTOTYPE v0.2 — AI POWERED</div>
      </header>

      <div style={{ display: "grid", gridTemplateColumns: "300px 1fr 360px", minHeight: "calc(100vh - 60px)" }}>

        {/* SIDEBAR */}
        <aside style={{ background: "white", borderRight: "1px solid #E5E7EB", padding: "1.5rem", display: "flex", flexDirection: "column", gap: "1.5rem", overflowY: "auto" }}>

          {/* Upload */}
          <div>
            <div style={labelStyle}>Document</div>
            {!fileName ? (
              <div onClick={() => fileInputRef.current.click()} style={uploadZoneStyle}>
                <svg width="32" height="32" viewBox="0 0 32 32" fill="none" style={{ margin: "0 auto 8px", display: "block", color: "#C8973A" }}><path d="M16 22V10M10 16l6-6 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/><rect x="4" y="4" width="24" height="24" rx="3" stroke="currentColor" strokeWidth="1.5"/></svg>
                <p style={{ fontSize: 12, color: "#6B7280" }}><strong style={{ color: "#0A1628" }}>Click to upload</strong> or drag and drop<br />PDF or Word document</p>
                <input ref={fileInputRef} type="file" accept=".docx,.doc" onChange={handleFile} style={{ display: "none" }} />
              </div>
            ) : (
              <div style={{ display: "flex", alignItems: "center", gap: 8, background: "#F8F6F1", border: "1px solid #E5E7EB", borderRadius: 6, padding: "8px 12px", fontSize: 12, fontWeight: 500 }}>
                <span style={{ flex: 1 }}>{fileName.length > 26 ? fileName.slice(0,23)+"..." : fileName}</span>
                <button onClick={removeFile} style={{ background: "none", border: "none", cursor: "pointer", color: "#6B7280", fontSize: 16 }}>×</button>
              </div>
            )}
          </div>

          {/* Terms */}
          <div>
            <div style={labelStyle}>Flagged Terms</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 220, overflowY: "auto", marginBottom: 8 }}>
              {terms.map((t, i) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: 6, background: "#F8F6F1", borderRadius: 6, padding: "6px 10px", fontSize: 12 }}>
                  <div style={{ width: 10, height: 10, borderRadius: 2, background: COLORS[i % COLORS.length], flexShrink: 0 }} />
                  <span style={{ flex: 1, fontWeight: 500 }}>{t}</span>
                  <span style={{ fontSize: 11, fontWeight: 600, color: "#6B7280" }}>{termCounts[t] !== undefined ? termCounts[t] : ""}</span>
                  <button onClick={() => removeTerm(i)} style={{ background: "none", border: "none", cursor: "pointer", color: "#6B7280", fontSize: 14 }}>×</button>
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <input value={newTerm} onChange={e => setNewTerm(e.target.value)} onKeyDown={e => e.key === "Enter" && addTerm()} placeholder="Add a term..." style={{ flex: 1, border: "1px solid #E5E7EB", borderRadius: 6, padding: "7px 10px", fontSize: 12, fontFamily: "Inter, sans-serif", outline: "none", background: "#F8F6F1" }} />
              <button onClick={addTerm} style={addBtnStyle}>Add</button>
            </div>
          </div>

          {/* Summary */}
          {scanned && (
            <div>
              <div style={labelStyle}>Results</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                {[["Matches", matches.length, "#0A1628"], ["Terms Found", Object.values(termCounts).filter(c=>c>0).length, "#0A1628"], ["Clear", clearCount, "#059669"], ["Flagged", flagCount, "#DC2626"]].map(([lbl, num, color]) => (
                  <div key={lbl} style={{ background: "#F8F6F1", borderRadius: 6, padding: "10px 12px", border: "1px solid #E5E7EB" }}>
                    <div style={{ fontSize: 20, fontWeight: 600, color, lineHeight: 1, marginBottom: 2 }}>{num}</div>
                    <div style={{ fontSize: 10, color: "#6B7280", textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 500 }}>{lbl}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <button onClick={runScan} disabled={!docText || !terms.length} style={scanBtnStyle(!docText || !terms.length)}>Scan Document</button>
        </aside>

        {/* MAIN */}
        <main style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
          {scanned && (
            <div style={{ background: "white", borderBottom: "1px solid #E5E7EB", padding: "10px 1.5rem", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, color: "#6B7280", fontWeight: 500 }}>Navigate:</span>
              <button onClick={() => setCurrentMatch(m => Math.max(0, m-1))} style={navBtnStyle}>↑ Prev</button>
              <button onClick={() => setCurrentMatch(m => Math.min(matches.length-1, m+1))} style={navBtnStyle}>Next ↓</button>
              <span style={{ fontSize: 12, fontWeight: 600, padding: "5px 10px", background: "#F5E6C8", borderRadius: 6, border: "1px solid #C8973A" }}>{matches.length > 0 ? `${currentMatch+1} of ${matches.length}` : "0 matches"}</span>
              <button onClick={exportReport} style={{ marginLeft: "auto", background: "#F8F6F1", color: "#0A1628", border: "1px solid #E5E7EB", borderRadius: 6, padding: "6px 14px", fontSize: 12, fontWeight: 500, cursor: "pointer" }}>Export Report</button>
            </div>
          )}

          <div style={{ flex: 1, overflowY: "auto", padding: "2rem 2.5rem", background: "#F8F6F1" }}>
            {!docText ? (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", gap: 12, color: "#6B7280", textAlign: "center" }}>
                <svg width="52" height="52" viewBox="0 0 52 52" fill="none"><rect x="8" y="4" width="36" height="44" rx="3" stroke="#E5E7EB" strokeWidth="2"/><path d="M16 16h20M16 22h20M16 28h12" stroke="#E5E7EB" strokeWidth="2" strokeLinecap="round"/></svg>
                <h3 style={{ fontSize: 15, color: "#0A1628", fontWeight: 500 }}>No document loaded</h3>
                <p style={{ fontSize: 13, maxWidth: 280, lineHeight: 1.6 }}>Upload a Word document, add the terms to flag, then click Scan Document.</p>
              </div>
            ) : (
              <div style={{ background: "white", border: "1px solid #E5E7EB", borderRadius: 6, padding: "2.5rem", maxWidth: 780, margin: "0 auto", boxShadow: "0 1px 4px rgba(0,0,0,0.05)", lineHeight: 1.8, fontSize: 14 }}>
                {renderHighlighted()}
              </div>
            )}
          </div>
        </main>

        {/* AI PANEL */}
        <aside style={{ background: "white", borderLeft: "1px solid #E5E7EB", display: "flex", flexDirection: "column", overflow: "hidden" }}>
          <div style={{ background: "#0A1628", padding: "1rem 1.25rem" }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: "white", marginBottom: 2 }}>AI Contract Analysis</div>
            <div style={{ fontSize: 11, color: "#C8973A" }}>Powered by Lyzr Studio</div>
          </div>

          {/* Send Button */}
          <div style={{ padding: "1rem 1.25rem", borderBottom: "1px solid #E5E7EB", background: "#F8F6F1" }}>
            <button onClick={sendToAgent} disabled={!scanned || !matches.length || isAnalyzing} style={sendBtnStyle(!scanned || !matches.length || isAnalyzing, isAnalyzing)}>
              {isAnalyzing ? (
                <><span style={spinnerStyle} />Analyzing {matches.length} clauses...</>
              ) : (
                <><svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M2 8h12M9 4l5 4-5 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg> Send to Agent for Analysis</>
              )}
            </button>
            <div style={{ fontSize: 11, color: "#6B7280", marginTop: 6, textAlign: "center", lineHeight: 1.4 }}>
              {!scanned ? "Scan a document first." : isAnalyzing ? progressLabel : analysisComplete ? `Analysis complete. ${matches.length} clauses reviewed.` : `${matches.length} clause${matches.length !== 1 ? "s" : ""} ready for AI analysis.`}
            </div>
            {(isAnalyzing || analysisComplete) && (
              <div style={{ marginTop: 8 }}>
                <div style={{ height: 4, background: "#E5E7EB", borderRadius: 2, overflow: "hidden" }}>
                  <div style={{ height: 4, background: "#C8973A", borderRadius: 2, width: `${progress}%`, transition: "width 0.3s" }} />
                </div>
              </div>
            )}
          </div>

          {/* Results */}
          <div style={{ flex: 1, overflowY: "auto", padding: "1rem", display: "flex", flexDirection: "column", gap: 8 }}>
            {!scanned ? (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", flex: 1, gap: 8, color: "#6B7280", padding: "2rem 1rem", textAlign: "center" }}>
                <svg width="40" height="40" viewBox="0 0 40 40" fill="none"><circle cx="20" cy="20" r="16" stroke="#E5E7EB" strokeWidth="2"/><path d="M14 20h12M20 14v12" stroke="#E5E7EB" strokeWidth="2" strokeLinecap="round"/></svg>
                <p style={{ fontSize: 12, lineHeight: 1.6, maxWidth: 230 }}>Once you scan a document, click "Send to Agent for Analysis" to have the AI review every flagged clause at once.</p>
              </div>
            ) : (
              <>
                {ov && (
                  <div style={{ border: "1.5px solid #E5E7EB", borderRadius: 6, padding: 12, background: "#F8F6F1" }}>
                    <div style={{ fontSize: 10, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.1em", color: "#6B7280", marginBottom: 8 }}>Overall Document Verdict</div>
                    <div style={{ fontSize: 13, fontWeight: 700, padding: "8px 12px", borderRadius: 6, textAlign: "center", ...verdictBg(ov.cls) }}>{ov.icon} {ov.label}</div>
                  </div>
                )}
                {matches.map((m, i) => {
                  const v = verdicts[m.id];
                  const termIdx = terms.indexOf(m.term);
                  const color = COLORS[termIdx % COLORS.length] || "#FEF08A";
                  const cls = v ? (v.verdict === "Clear" ? "clear" : v.verdict === "Escalate to Legal" ? "escalate" : "flag") : null;
                  return (
                    <div key={m.id} style={{ border: "1px solid #E5E7EB", borderRadius: 6, overflow: "hidden" }}>
                      <div style={{ padding: "8px 12px", display: "flex", alignItems: "center", gap: 8, background: "#F8F6F1", borderBottom: "1px solid #E5E7EB", cursor: "pointer" }} onClick={() => setCurrentMatch(i)}>
                        <div style={{ width: 8, height: 8, borderRadius: 2, background: color, flexShrink: 0 }} />
                        <span style={{ fontSize: 12, fontWeight: 600, flex: 1 }}>{m.term}</span>
                        <span style={{ fontSize: 10, color: "#6B7280" }}>#{i+1}</span>
                      </div>
                      <div style={{ padding: "10px 12px" }}>
                        {!v ? (
                          isAnalyzing ? (
                            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: 8, background: "#F8F6F1", borderRadius: 6 }}>
                              <span style={spinnerStyle} />
                              <span style={{ fontSize: 12, color: "#6B7280" }}>Analyzing...</span>
                            </div>
                          ) : (
                            <div style={{ fontSize: 11, color: "#9CA3AF", fontStyle: "italic" }}>Not yet analyzed</div>
                          )
                        ) : (
                          <div style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "8px 10px", borderRadius: 6, ...verdictBg(cls) }}>
                            <span style={{ fontSize: 15, flexShrink: 0, marginTop: 1 }}>{cls === "clear" ? "✓" : cls === "escalate" ? "⚠" : "⚡"}</span>
                            <div>
                              <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", marginBottom: 3, ...verdictColor(cls) }}>{v.verdict}</div>
                              <div style={{ fontSize: 11, lineHeight: 1.5, color: "#0A1628", marginBottom: 3 }}>{v.reason}</div>
                              <div style={{ fontSize: 10, color: "#6B7280", fontStyle: "italic", lineHeight: 1.4 }}>{v.recommendation}</div>
                              <div style={{ fontSize: 10, color: "#6B7280", marginTop: 3 }}>Confidence: {v.confidence}</div>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );

  function renderHighlighted() {
    if (!matches.length) {
      return docText.split("\n").map((line, i) => <p key={i}>{line}</p>);
    }
    const parts = [];
    let lastIndex = 0;
    const sorted = [...matches].sort((a, b) => a.matchIndex - b.matchIndex);
    sorted.forEach((m, i) => {
      const termIdx = terms.indexOf(m.term);
      const color = COLORS[termIdx % COLORS.length];
      const v = verdicts[m.id];
      const border = v ? (v.verdict === "Clear" ? "2px solid #059669" : v.verdict === "Escalate to Legal" ? "2px solid #DC2626" : "2px solid #D97706") : "none";
      if (m.matchIndex > lastIndex) parts.push(<span key={`t-${i}`}>{docText.substring(lastIndex, m.matchIndex)}</span>);
      parts.push(<mark key={m.id} onClick={() => setCurrentMatch(matches.indexOf(m))} style={{ background: color, borderRadius: 2, padding: "1px 2px", fontWeight: 600, cursor: "pointer", borderBottom: border }}>{docText.substring(m.matchIndex, m.matchIndex + m.term.length)}</mark>);
      lastIndex = m.matchIndex + m.term.length;
    });
    if (lastIndex < docText.length) parts.push(<span key="end">{docText.substring(lastIndex)}</span>);
    return <div style={{ whiteSpace: "pre-wrap" }}>{parts}</div>;
  }
}

const labelStyle = { fontSize: 10, fontWeight: 600, letterSpacing: "0.1em", textTransform: "uppercase", color: "#6B7280", marginBottom: 8 };
const uploadZoneStyle = { border: "1.5px dashed #E5E7EB", borderRadius: 6, padding: "1.25rem", textAlign: "center", cursor: "pointer", background: "#F8F6F1" };
const addBtnStyle = { background: "#0A1628", color: "white", border: "none", borderRadius: 6, padding: "7px 12px", fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: "Inter, sans-serif" };
const scanBtnStyle = (disabled) => ({ width: "100%", background: disabled ? "#E5E7EB" : "#C8973A", color: disabled ? "#9CA3AF" : "#0A1628", border: "none", borderRadius: 6, padding: 11, fontSize: 13, fontWeight: 600, cursor: disabled ? "not-allowed" : "pointer", fontFamily: "Inter, sans-serif" });
const navBtnStyle = { background: "#F8F6F1", border: "1px solid #E5E7EB", borderRadius: 6, padding: "5px 10px", fontSize: 12, fontWeight: 500, cursor: "pointer", fontFamily: "Inter, sans-serif", color: "#0A1628" };
const sendBtnStyle = (disabled, analyzing) => ({ width: "100%", background: disabled ? "#E5E7EB" : analyzing ? "#2a4a7a" : "#0A1628", color: disabled ? "#9CA3AF" : "white", border: "none", borderRadius: 6, padding: 13, fontSize: 13, fontWeight: 600, cursor: disabled ? "not-allowed" : "pointer", fontFamily: "Inter, sans-serif", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 });
const spinnerStyle = { width: 14, height: 14, border: "2px solid rgba(255,255,255,0.3)", borderTop: "2px solid white", borderRadius: "50%", display: "inline-block", animation: "spin 0.8s linear infinite" };
const verdictBg = (cls) => ({ background: cls === "clear" ? "#D1FAE5" : cls === "escalate" ? "#FEE2E2" : "#FEF3C7" });
const verdictColor = (cls) => ({ color: cls === "clear" ? "#065F46" : cls === "escalate" ? "#991B1B" : "#92400E" });