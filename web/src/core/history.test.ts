import { describe, expect, it } from "vitest";
import { createDocument } from "./document";
import {
  commitDocumentHistory, createDocumentHistory, recordGestureHistory,
  redoDocumentHistory, undoDocumentHistory
} from "./history";

describe("document undo and redo history", () => {
  it("undoes and redoes committed edits", () => {
    const initial = createDocument();
    const firstEdit = { ...initial, width: 640 };
    const secondEdit = { ...firstEdit, height: 480 };
    const edited = commitDocumentHistory(commitDocumentHistory(createDocumentHistory(initial), firstEdit), secondEdit);
    expect(undoDocumentHistory(edited).present).toBe(firstEdit);
    expect(redoDocumentHistory(undoDocumentHistory(edited)).present).toBe(secondEdit);
  });

  it("records a pointer gesture as one history entry", () => {
    const initial = createDocument();
    const intermediate = { ...initial, width: 500 };
    const finished = { ...intermediate, height: 400 };
    const history = createDocumentHistory(initial);
    const afterGesture = recordGestureHistory({ ...history, present: finished }, initial);
    expect(afterGesture.past).toEqual([initial]);
    expect(undoDocumentHistory(afterGesture).present).toBe(initial);
  });

  it("does not create entries for unchanged documents and clears redo after a new edit", () => {
    const initial = createDocument();
    const firstEdit = { ...initial, width: 640 };
    const edited = commitDocumentHistory(createDocumentHistory(initial), firstEdit);
    expect(commitDocumentHistory(edited, firstEdit)).toBe(edited);
    const undone = undoDocumentHistory(edited);
    expect(undone.future).toEqual([firstEdit]);
    const branched = commitDocumentHistory(undone, { ...initial, height: 480 });
    expect(branched.future).toEqual([]);
    expect(redoDocumentHistory(branched)).toBe(branched);
  });

  it("bounds the number of undo snapshots", () => {
    const first = createDocument();
    const second = { ...first, width: 2 };
    const third = { ...second, width: 3 };
    const fourth = { ...third, width: 4 };
    const history = commitDocumentHistory(
      commitDocumentHistory(commitDocumentHistory(createDocumentHistory(first), second, 2), third, 2),
      fourth, 2
    );
    expect(history.past).toEqual([second, third]);
  });
});
