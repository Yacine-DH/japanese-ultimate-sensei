import { OVERLAY_DEFAULT_BOTTOM_PX } from '../lib/overlay-position';

export const OVERLAY_SHADOW_CSS = `
.sensei-overlay-root {
  position: fixed;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  pointer-events: none;
  box-sizing: border-box;
  padding-bottom: ${OVERLAY_DEFAULT_BOTTOM_PX}px;
  font-family: "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", sans-serif;
}
.sensei-toast {
  position: absolute;
  top: 16px;
  right: 16px;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 340px;
  background: rgba(15, 23, 42, 0.94);
  color: #38bdf8;
  border: 1px solid rgba(56, 189, 248, 0.45);
  border-radius: 8px;
  padding: 7px 12px;
  font-size: 13px;
  font-weight: 600;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s ease;
  z-index: 14;
  text-align: left;
}
.sensei-toast.visible {
  opacity: 1;
}
.sensei-toast.visible.interactive {
  pointer-events: auto;
}
.sensei-toast-thumb {
  width: 56px;
  height: 34px;
  object-fit: cover;
  border-radius: 4px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  flex-shrink: 0;
}
.sensei-toast-meta {
  display: block;
  font-size: 11px;
  font-weight: 500;
  color: #94a3b8;
  margin-top: 2px;
}
.sensei-toast-hint {
  display: block;
  font-size: 11px;
  font-weight: 500;
  color: #cbd5e1;
  margin-top: 3px;
}
.sensei-toast-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 7px;
}
.sensei-toast-btn {
  background: #38bdf8;
  color: #0f172a;
  border: 1px solid #38bdf8;
  border-radius: 6px;
  padding: 3px 9px;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.sensei-toast-btn:hover {
  background: #7dd3fc;
}
.sensei-toast-close {
  background: #1e293b;
  color: #cbd5e1;
  border: 1px solid #475569;
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.sensei-toast-close:hover {
  background: #334155;
  color: #f8fafc;
}
.sensei-overlay-controls {
  position: absolute;
  top: 14px;
  left: 16px;
  display: none;
  align-items: center;
  gap: 6px;
  pointer-events: auto;
  opacity: 0.22;
  transition: opacity 0.16s ease;
  z-index: 8;
}
.sensei-overlay-controls.visible {
  display: flex;
}
.sensei-overlay-controls:hover,
.sensei-overlay-controls:focus-within {
  opacity: 1;
}
.sensei-overlay-ctrl-btn {
  background: rgba(15, 23, 42, 0.88);
  color: #e0f2fe;
  border: 1px solid rgba(56, 189, 248, 0.45);
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  backdrop-filter: blur(4px);
}
.sensei-overlay-ctrl-btn:hover {
  background: rgba(56, 189, 248, 0.24);
  border-color: #38bdf8;
  color: #f8fafc;
}
.sensei-sync-status {
  position: absolute;
  top: 14px;
  left: 16px;
  display: none;
  align-items: center;
  gap: 8px;
  background: rgba(15, 23, 42, 0.94);
  color: #e0f2fe;
  border: 1px solid #38bdf8;
  border-radius: 999px;
  padding: 5px 10px 5px 12px;
  font-size: 12px;
  font-weight: 600;
  pointer-events: auto;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
  z-index: 13;
}
.sensei-sync-status.visible {
  display: flex;
}
.sensei-sync-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #38bdf8;
  box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.35);
  animation: sensei-pulse 1.1s ease-in-out infinite;
}
@keyframes sensei-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}
.sensei-sync-cancel-btn {
  background: #1e293b;
  color: #cbd5e1;
  border: 1px solid #475569;
  border-radius: 999px;
  padding: 2px 8px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.sensei-sync-cancel-btn:hover {
  background: #334155;
  color: #f8fafc;
}
.sensei-sub-shell {
  position: relative;
  display: inline-flex;
  align-items: center;
  max-width: 86%;
  pointer-events: auto;
}
.sensei-sub-shell.empty {
  display: none;
}
.sensei-sub-shell.positioned {
  position: absolute;
  max-width: calc(100% - 16px);
}
.sensei-drag-grip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: stretch;
  min-width: 22px;
  padding: 0 5px;
  margin-right: 4px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.88);
  color: #94a3b8;
  font-size: 13px;
  line-height: 1;
  letter-spacing: -1px;
  cursor: grab;
  user-select: none;
  touch-action: none;
  opacity: 0;
  transition: opacity 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}
.sensei-sub-shell:hover .sensei-drag-grip,
.sensei-sub-shell:focus-within .sensei-drag-grip,
.sensei-sub-shell.dragging .sensei-drag-grip {
  opacity: 0.92;
}
.sensei-drag-grip:hover {
  color: #e0f2fe;
  border-color: #38bdf8;
}
.sensei-sub-shell.dragging .sensei-drag-grip {
  cursor: grabbing;
  color: #38bdf8;
  border-color: #38bdf8;
}
.sensei-sub-box {
  max-width: 100%;
  background: rgba(10, 15, 28, 0.82);
  color: #f8fafc;
  padding: 8px 18px 10px;
  border-radius: 10px;
  text-align: center;
  line-height: 1.65;
  font-size: clamp(18px, 2.4vw, 30px);
  text-shadow: 0 2px 4px rgba(0, 0, 0, 0.9);
  pointer-events: auto;
  user-select: text;
}
.sensei-sub-box:empty {
  display: none;
}
.sensei-line-item + .sensei-line-item {
  margin-top: 6px;
  padding-top: 4px;
  border-top: 1px solid rgba(148, 163, 184, 0.22);
}
.sensei-token {
  padding: 1px 2px;
  border-radius: 4px;
  transition: background 0.12s ease;
}
.sensei-token.content {
  cursor: pointer;
}
.sensei-token.proper-noun {
  cursor: pointer;
  color: #e2e8f0;
}
.sensei-token.content:hover,
.sensei-token.proper-noun:hover {
  background: rgba(56, 189, 248, 0.25);
}
.sensei-token.highlighted {
  border-bottom: 2px solid #38bdf8;
  color: #e0f2fe;
}
.sensei-token.learning {
  border-bottom: 2px dotted #f59e0b;
}
.sensei-jp-line ruby {
  ruby-position: over;
}
.sensei-jp-line rt {
  font-size: 0.52em;
  color: #cbd5e1;
  font-weight: 500;
}
.sensei-romaji-line {
  margin-top: 4px;
  font-size: 0.56em;
  color: #94a3b8;
  letter-spacing: 0.02em;
}
.sensei-translation-line {
  margin-top: 4px;
  font-size: 0.58em;
  color: #bae6fd;
  line-height: 1.38;
  font-weight: 400;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
}
.sensei-line-explain-btn {
  margin-left: 8px;
  vertical-align: middle;
  font-size: 0.44em;
  line-height: 1.2;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid rgba(129, 140, 248, 0.55);
  background: rgba(30, 41, 59, 0.85);
  color: #c7d2fe;
  font-weight: 600;
  cursor: pointer;
  opacity: 0.35;
  transition: opacity 0.15s ease, background 0.15s ease;
}
.sensei-sub-box:hover .sensei-line-explain-btn,
.sensei-line-explain-btn:focus {
  opacity: 1;
}
.sensei-line-explain-btn:hover {
  background: rgba(79, 70, 229, 0.55);
}
.sensei-explain-panel {
  display: none;
  position: absolute;
  top: 20px;
  left: 20px;
  width: min(460px, calc(100% - 40px));
  max-height: calc(100% - 96px);
  background: rgba(15, 23, 42, 0.96);
  border: 1px solid #818cf8;
  border-radius: 12px;
  padding: 14px 16px;
  color: #f8fafc;
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.72);
  pointer-events: auto;
  user-select: text;
  flex-direction: column;
  gap: 10px;
  font-size: 13px;
  text-align: left;
  z-index: 12;
}
.sensei-explain-panel.visible {
  display: flex;
}
.sensei-explain-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.sensei-explain-title {
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #a5b4fc;
}
.sensei-explain-jp {
  font-size: 15px;
  font-weight: 600;
  color: #f8fafc;
  margin-top: 3px;
  line-height: 1.45;
}
.sensei-explain-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.sensei-explain-btn {
  background: #1e293b;
  color: #cbd5e1;
  border: 1px solid #475569;
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.sensei-explain-btn:hover {
  background: #334155;
  color: #f8fafc;
}
.sensei-explain-body {
  overflow-y: auto;
  max-height: 320px;
  padding-right: 4px;
  line-height: 1.55;
  color: #e2e8f0;
}
.sensei-explain-body h3,
.sensei-explain-body h4,
.sensei-explain-body h5 {
  margin: 8px 0 4px;
  color: #7dd3fc;
  font-size: 13px;
}
.sensei-explain-body p {
  margin: 6px 0;
}
.sensei-explain-body ul,
.sensei-explain-body ol {
  margin: 6px 0;
  padding-left: 18px;
}
.sensei-explain-body li {
  margin-bottom: 4px;
}
.sensei-explain-body strong {
  color: #f8fafc;
}
.sensei-explain-body code {
  background: #1e293b;
  color: #7dd3fc;
  padding: 1px 4px;
  border-radius: 4px;
  font-size: 12px;
}
.sensei-explain-body pre {
  background: #020617;
  border: 1px solid #334155;
  border-radius: 6px;
  padding: 8px;
  overflow-x: auto;
  font-size: 12px;
}
.sensei-explain-body blockquote {
  border-left: 2px solid #818cf8;
  margin: 6px 0;
  padding-left: 10px;
  color: #cbd5e1;
}
.sensei-explain-loading {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 0;
  color: #cbd5e1;
}
.sensei-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid rgba(129, 140, 248, 0.35);
  border-top-color: #818cf8;
  border-radius: 50%;
  flex-shrink: 0;
  margin-top: 2px;
  animation: sensei-spin 0.8s linear infinite;
}
@keyframes sensei-spin {
  to {
    transform: rotate(360deg);
  }
}
.sensei-explain-footer {
  font-size: 11px;
  color: #94a3b8;
  border-top: 1px solid #1e293b;
  padding-top: 6px;
}
.sensei-hover-popup {
  display: none;
  position: absolute;
  bottom: calc(100% + 10px);
  left: 50%;
  transform: translateX(-50%);
  width: 320px;
  max-width: 90vw;
  background: rgba(15, 23, 42, 0.96);
  border: 1px solid #334155;
  border-radius: 10px;
  padding: 12px 14px;
  color: #f8fafc;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.55);
  pointer-events: auto;
  text-align: left;
  font-size: 14px;
  line-height: 1.4;
  z-index: 11;
}
.sensei-sub-shell.popup-below .sensei-hover-popup {
  bottom: auto;
  top: calc(100% + 10px);
}
.sensei-hover-popup.visible {
  display: block;
}
.sensei-popup-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.sensei-popup-lemma {
  font-size: 18px;
  font-weight: 700;
  color: #f8fafc;
}
.sensei-popup-reading {
  font-size: 13px;
  color: #38bdf8;
  margin-left: 6px;
}
.sensei-popup-pos {
  font-size: 11px;
  color: #94a3b8;
  background: #1e293b;
  padding: 2px 6px;
  border-radius: 4px;
}
.sensei-popup-glosses {
  margin: 6px 0 10px;
  padding-left: 18px;
  color: #e2e8f0;
  font-size: 13px;
}
.sensei-popup-glosses li {
  margin-bottom: 3px;
}
.sensei-popup-actions {
  display: flex;
  gap: 6px;
}
.sensei-popup-actions button {
  flex: 1;
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid #475569;
  background: #1e293b;
  color: #f8fafc;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.sensei-popup-actions button.known {
  border-color: #22c55e;
  color: #86efac;
}
.sensei-popup-actions button.save {
  border-color: #38bdf8;
  color: #7dd3fc;
}
.sensei-popup-actions button:hover {
  background: #334155;
}
.sensei-missed-panel {
  display: none;
  position: absolute;
  top: 20px;
  right: 20px;
  width: min(420px, calc(100% - 40px));
  max-height: calc(100% - 96px);
  background: rgba(15, 23, 42, 0.96);
  border: 1px solid #38bdf8;
  border-radius: 12px;
  padding: 14px 16px;
  color: #f8fafc;
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.7);
  pointer-events: auto;
  flex-direction: column;
  gap: 10px;
  font-size: 13px;
  text-align: left;
  z-index: 10;
}
.sensei-missed-panel.visible {
  display: flex;
}
.sensei-missed-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.sensei-missed-title {
  font-size: 15px;
  font-weight: 700;
  color: #7dd3fc;
}
.sensei-missed-close {
  background: #1e293b;
  color: #cbd5e1;
  border: 1px solid #475569;
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 11px;
  cursor: pointer;
}
.sensei-missed-list {
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 280px;
  padding-right: 4px;
}
.sensei-missed-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  background: #0f172a;
  border: 1px solid #334155;
  border-radius: 8px;
  padding: 7px 9px;
  cursor: pointer;
}
.sensei-missed-row input {
  margin-top: 3px;
  flex-shrink: 0;
}
.sensei-missed-word {
  font-weight: 700;
  color: #f8fafc;
  font-size: 14px;
}
.sensei-missed-reading {
  color: #38bdf8;
  font-size: 12px;
  margin-left: 5px;
}
.sensei-missed-meta {
  color: #94a3b8;
  font-size: 11px;
  margin-left: 6px;
}
.sensei-missed-gloss {
  color: #cbd5e1;
  font-size: 12px;
  margin-top: 2px;
}
.sensei-missed-example {
  color: #94a3b8;
  font-size: 11px;
  margin-top: 2px;
}
.sensei-missed-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.sensei-missed-bar button {
  padding: 5px 9px;
  border-radius: 6px;
  border: 1px solid #475569;
  background: #1e293b;
  color: #f8fafc;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.sensei-missed-bar button.primary {
  background: #38bdf8;
  border-color: #38bdf8;
  color: #0f172a;
}
.sensei-missed-bar button.known {
  border-color: #22c55e;
  color: #86efac;
}
.sensei-missed-bar button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
`;
