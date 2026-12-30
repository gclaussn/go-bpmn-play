import { describe, it } from "node:test"
import assert from "node:assert"

import { collectMarkers } from "./bpmn-viewer.js"

describe("bpmn-viewer", () => {
  it("collectMarkers", () => {
    it("undefined", () => {
      const results = collectMarkers(undefined)
      assert.equal(Object.keys(results).length, 0)
    })

    it("null", () => {
      const results = collectMarkers(null)
      assert.equal(Object.keys(results).length, 0)
    })

    it("empty", () => {
      const results = collectMarkers([])
      assert.equal(Object.keys(results).length, 0)
    })

    it("should exclude process", () => {
      const results = collectMarkers([
        {bpmnElementId: "a", bpmnElementType: "PROCESS", state: "STARTED"},
        {bpmnElementId: "b", bpmnElementType: "NONE_START_EVENT", state: "STARTED"},
      ])

      assert.equal(Object.keys(results).length, 1)
      assert.ok(results["b"])
    })

    it("should exclude CANCELED, COMPLETED, QUEUED and TERMINATED", () => {
      const results = collectMarkers([
        {bpmnElementId: "a", bpmnElementType: "A", state: "CANCELED"},
        {bpmnElementId: "b", bpmnElementType: "B", state: "COMPLETED"},
        {bpmnElementId: "c", bpmnElementType: "C", state: "QUEUED"},
        {bpmnElementId: "d", bpmnElementType: "D", state: "TERMINATED"},
      ])

      assert.equal(Object.keys(results).length, 0)
    })

    it("should exclude sub-process that is not in state CREATED", () => {
      const results = collectMarkers([
        {bpmnElementId: "a", bpmnElementType: "SUB_PROCESS", state: "CREATED"},
        {bpmnElementId: "b", bpmnElementType: "SUB_PROCESS", state: "STARTED"},
      ])

      assert.equal(Object.keys(results).length, 1)
      assert.ok(results["a"])
    })

    it("should mark job", () => {
      const results = collectMarkers([
        {bpmnElementId: "a", bpmnElementType: "SERVICE_TASK", state: "STARTED", job: {state: "DUE"}},
      ])

      assert.equal(Object.keys(results).length, 1)
      assert.equal(results["a"], "viewer-marker-work-DUE")
    })

    it("should mark task", () => {
      const results = collectMarkers([
        {bpmnElementId: "a", bpmnElementType: "TIMER_CATCH_EVENT", state: "STARTED", job: {state: "CREATED"}},
      ])

      assert.equal(Object.keys(results).length, 1)
      assert.equal(results["a"], "viewer-marker-work-CREATED")
    })

    it("should mark user task", () => {
      const results = collectMarkers([
        {bpmnElementId: "a", bpmnElementType: "USER_TASK", state: "STARTED", userTask: {state: "STARTED"}},
      ])

      assert.equal(Object.keys(results).length, 1)
      assert.equal(results["a"], "viewer-marker-user-task-STARTED")
    })

    it("should use a special style for started call activities", () => {
      const results = collectMarkers([
        {bpmnElementId: "a", bpmnElementType: "CALL_ACTIVITY", state: "CREATED"},
        {bpmnElementId: "b", bpmnElementType: "CALL_ACTIVITY", state: "STARTED"},
      ])

      assert.equal(Object.keys(results).length, 2)
      assert.equal(results["a"], "viewer-marker-CREATED")
      assert.equal(results["b"], "viewer-marker-call-activity-STARTED")
    })

    it("should mark all completed when process instance completed, but exclude sub-processes", () => {
      const results = collectMarkers([
        {bpmnElementId: "a", bpmnElementType: "PROCESS", endedAt: "2026-05-15T16:22:49.44Z"},
        {bpmnElementId: "b", bpmnElementType: "B", state: "COMPLETED"},
        {bpmnElementId: "c", bpmnElementType: "SUB_PROCESS", state: "COMPLETED"},
        {bpmnElementId: "d", bpmnElementType: "D", state: "CANCELED"},
        {bpmnElementId: "e", bpmnElementType: "E", state: "TERMINATED"},
        {bpmnElementId: "f", bpmnElementType: "CALL_ACTIVITY", state: "COMPLETED"},
      ])

      assert.equal(Object.keys(results).length, 2)
      assert.equal(results["b"], "viewer-marker-COMPLETED")
      assert.equal(results["f"], "viewer-marker-call-activity-COMPLETED")
    })
  })
})
