import { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { EmptyState, Feedback, LoadingState } from "../components/Feedback.jsx";
import { PageHeader } from "../components/PageHeader.jsx";

export function LaundryPage() {
  const [overview, setOverview] = useState(null);
  const [selected, setSelected] = useState([]);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [photoAssist, setPhotoAssist] = useState(false);
  const [photos, setPhotos] = useState([]);
  const [photoConsent, setPhotoConsent] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [handoffReviewId, setHandoffReviewId] = useState("");

  const loadOverview = useCallback(async () => setOverview(await api.get("/laundry")), []);
  useEffect(() => {
    loadOverview().catch((requestError) => setError(requestError.message)).finally(() => setLoading(false));
  }, [loadOverview]);

  useEffect(() => {
    api.get("/laundry/vision").then((result) => setPhotoAssist(result.photoAssist)).catch(() => setPhotoAssist(false));
  }, []);

  const canSubmit = overview?.canSubmit ?? false;
  const selectedSet = new Set(selected);

  function toggleItem(id) {
    setSelected((current) => current.includes(id) ? current.filter((itemId) => itemId !== id) : [...current, id]);
  }

  async function sendCycle(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.post("/laundry", { itemIds: selected, ...(handoffReviewId ? { handoffReviewId } : {}) });
      setSelected([]);
      setReviewing(false);
      setSuggestions([]);
      setHandoffReviewId("");
      await loadOverview();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function analyzePhotos() {
    if (!photos.length || photos.length > 5 || !photoConsent) return;
    setAnalyzing(true);
    setError("");
    try {
      const body = new FormData();
      body.append("photoConsent", "true");
      photos.forEach((photo) => body.append("photos", photo));
      const result = await api.post("/laundry/handoff-preview", body);
      const suggestions = result.suggestions ?? [];
      setSuggestions(suggestions);
      setHandoffReviewId(result.handoffReviewId);
      setSelected([...new Set(suggestions.flatMap((suggestion) => suggestion.candidateItemIds ?? []))]);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setAnalyzing(false);
    }
  }

  function clearPhotoReview() {
    setSuggestions([]);
    setHandoffReviewId("");
    setPhotos([]);
    setPhotoConsent(false);
  }

  async function finish(eventId, outcome) {
    setError("");
    try {
      await api.post(`/laundry/${eventId}/${outcome}`, {});
      await loadOverview();
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  return <>
    <PageHeader eyebrow="WASH, RETURN, REPEAT" title="Laundry" description="Keep the journey of each piece clear, from wash day to wardrobe." />
    <Feedback error={error} onDismiss={() => setError("")} />
    {loading ? <LoadingState label="Checking what's ready…" /> : <div className="laundry-layout">
      <section className="panel cycle-panel"><div className="section-title"><div><p className="eyebrow">START A CYCLE</p><h2>What are we washing?</h2></div><span className="cycle-orbit">◌</span></div>
        <div className="schedule-note"><span className="schedule-symbol">◷</span><div><strong>Your laundry days</strong><div className="day-chips">{overview.laundryDays.length ? overview.laundryDays.map((day) => <span key={day}>{day}</span>) : <small>Choose days in Preferences</small>}</div></div></div>
        {!canSubmit && <p className="notice notice-warn">Today is {overview.currentDay}. Your schedule is set for other days.</p>}
        {photoAssist && overview.availableItems.length > 0 && <section className="photo-assist" aria-label="Photo-assisted handoff"><p className="eyebrow">PHOTO ASSIST</p><h3>Start with a photo of your laundry</h3><p>Washday compares visible pieces with your closet and suggests matches. You choose what goes into the cycle.</p>{!suggestions.length ? <><label className="photo-picker">Choose 1–5 photos<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => setPhotos(Array.from(event.target.files ?? []).slice(0, 5))} /></label>{photos.length > 0 && <small>{photos.length} photo{photos.length === 1 ? "" : "s"} selected · max 5 MB each</small>}<label className="photo-consent"><input type="checkbox" checked={photoConsent} onChange={(event) => setPhotoConsent(event.target.checked)} /><span>I agree to send these photos and up to 20 of my closet photos to Google Gemini for suggestions. Washday does not save the new photos, but the provider's data terms apply.</span></label><button type="button" className="button button-outline" disabled={!photos.length || photos.length > 5 || !photoConsent || analyzing} onClick={analyzePhotos}>{analyzing ? "Reviewing photos…" : "Suggest pieces from photos"}</button></> : <div className="suggestion-list"><div className="handoff-review" role="status"><strong>Suggestions are ready for your review</strong><small>AI can miss or misidentify clothes. Confirm each piece in the list below.</small></div>{suggestions.map((suggestion, index) => <article className="garment-suggestion" key={`${index}-${suggestion.description}`}><strong>{suggestion.description}</strong><small>{suggestion.category} · {suggestion.confidenceBand} suggestion · {suggestion.reviewReason}</small><div>{(suggestion.candidateItemIds ?? []).map((id) => { const item = overview.availableItems.find((candidate) => candidate._id === id); return item ? <label className="suggested-item" key={id}><input type="checkbox" checked={selectedSet.has(id)} onChange={() => toggleItem(id)} disabled={!canSubmit || reviewing} />{item.name}</label> : null; })}{!suggestion.candidateItemIds?.length && <small>No closet match suggested. Choose from the full closet list.</small>}</div></article>)}<button type="button" className="text-button" onClick={clearPhotoReview}>Discard suggestions and photos</button></div>}</section>}
        {overview.availableItems.length ? <form onSubmit={sendCycle}><div className="select-list"><h3>Available pieces</h3>{overview.availableItems.map((item) => <label className={`select-item${selectedSet.has(item._id) ? " selected" : ""}`} key={item._id}><input type="checkbox" checked={selectedSet.has(item._id)} onChange={() => toggleItem(item._id)} disabled={!canSubmit || reviewing} /><span className="check-visual">✓</span><span className="select-item-copy"><strong>{item.name}</strong><small>{item.category}</small></span><span className="status-dot" /></label>)}</div>{reviewing && <div className="handoff-review" role="status"><strong>Review this handoff</strong><span>{selected.map((id) => overview.availableItems.find((item) => item._id === id)?.name).filter(Boolean).join(" · ")}</span><small>Confirm only the pieces you are placing in the laundry bag.</small></div>}{reviewing ? <div className="handoff-actions"><button type="button" className="button button-outline" onClick={() => setReviewing(false)} disabled={busy}>Edit selection</button><button className="button button-primary" aria-label="Confirm handoff" disabled={!canSubmit || busy}>{busy ? "Saving cycle…" : "Confirm handoff"}<span aria-hidden="true">→</span></button></div> : <button type="button" className="button button-primary button-wide" disabled={!canSubmit || selected.length === 0 || busy} onClick={() => setReviewing(true)}>Review {selected.length || "selected"} {selected.length === 1 ? "piece" : "pieces"}<span aria-hidden="true">→</span></button>}</form> : <EmptyState icon="✓" title="Nothing waiting to wash" description="Your available clothes will show up here." />}
      </section>
      <section className="panel history-panel"><div className="section-title"><div><p className="eyebrow">YOUR RECORD</p><h2>Recent cycles</h2></div><span className="history-count">{overview.history.length}</span></div>
        {overview.sessions?.length > 0 && <section className="return-sessions" aria-label="Return progress"><h3>Return progress</h3>{overview.sessions.slice(0, 5).map((session) => <article className="return-session" key={session._id}><div className="return-session-heading"><strong>{session.status === "completed" ? "Return complete" : "Laundry return"}</strong><span>{session.returnedCount} of {session.expectedItemCount} returned</span></div><progress aria-label={`${session.returnedCount} of ${session.expectedItemCount} pieces returned`} value={session.returnedCount} max={session.expectedItemCount} /><p>{session.unresolvedCount ? `${session.unresolvedCount} still expected` : session.missingCount ? `${session.missingCount} marked missing` : "Every piece accounted for"}</p><ul>{session.events.map((event) => <li key={event._id}><span>{event.item?.name ?? "Archived item"}</span><small>{event.status === "pending" ? "Still expected" : event.status === "needs_review" ? "Needs review" : event.status === "returned" ? "Returned" : "Marked missing"}</small></li>)}</ul></article>)}</section>}
        {!overview.history.length ? <EmptyState icon="◷" title="Your story starts here" description="The items you send to laundry will be recorded here." /> : <ol className="history-list">{overview.history.map((event) => <li className="history-row" key={event._id}><span className={`history-marker marker-${event.status}`} /><div className="history-copy"><div className="history-row-top"><strong>{event.item?.name ?? "Archived item"}</strong><span className={`status-pill status-${event.status}`}>{event.status === "pending" ? "In the wash" : event.status === "needs_review" ? "Needs review" : event.status}</span></div><small>{event.item?.category} · Sent {new Date(event.sentAt).toLocaleDateString()}{event.returnedAt ? ` · Returned ${new Date(event.returnedAt).toLocaleDateString()}` : ""}</small>{["pending", "needs_review"].includes(event.status) && <div className="history-actions"><button className="text-button success-text" onClick={() => finish(event._id, "return")}>Mark returned</button><button className="text-button danger-text" onClick={() => finish(event._id, "missing")}>Report missing</button>{event.status === "pending" && <button className="text-button" onClick={() => finish(event._id, "review")}>Needs review</button>}</div>}</div></li>)}</ol>}
      </section>
    </div>}
  </>;
}
