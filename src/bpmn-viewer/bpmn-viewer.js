import { newOperation } from "../app.js"
import { bpmnXml, operations, processInstance } from "../state.js"
import { getBpmnXml, queryElementInstanceByParent, queryIncidentByJob, queryIncidentByTask } from "../play/play.js"

const MARKER_STYLE = "viewer-marker-"

/**
 * Collects markers for the given element instances - e.g. "viewer-marker-STARTED".
 * 
 * @param {Array} elementInstances The operation's element instances.
 * @returns A mapping between BPMN element ID and marker style.
 */
function collectMarkers(elementInstances) {
  if (!elementInstances) {
    return {}
  }

  if (_isProcessInstanceEnded(elementInstances)) {
    const results = {}

    for (let i = 1; i < elementInstances.length; i++) {
      const { bpmnElementId, bpmnElementType, state } = elementInstances[i]
      if (state == "COMPLETED" && bpmnElementType != "SUB_PROCESS") {
        if (bpmnElementType == "CALL_ACTIVITY") {
          results[bpmnElementId] = MARKER_STYLE + "call-activity-COMPLETED"
        } else {
          results[bpmnElementId] = MARKER_STYLE + "COMPLETED"
        }
      }
    }

    return results
  }

  return elementInstances.reduce((results, elementInstance) => {
    const { bpmnElementId, bpmnElementType, job, state, task, userTask } = elementInstance
    if (bpmnElementType == "PROCESS") {
      return results // exclude process
    }
    if (state != "CREATED" && state != "STARTED" && state != "SUSPENDED") {
      delete results[bpmnElementId]
      return results // exclude CANCELED, COMPLETED, QUEUED and TERMINATED
    }
    if (bpmnElementType == "SUB_PROCESS" && state != "CREATED") {
      delete results[bpmnElementId]
      return results // exclude sub-process that is not in state CREATED
    }

    if (job) {
      results[bpmnElementId] = MARKER_STYLE + "work-" + job.state
    } else if (task) {
      results[bpmnElementId] = MARKER_STYLE + "work-" + task.state
    } else if (userTask) {
      results[bpmnElementId] = MARKER_STYLE + "user-task-" + userTask.state
    } else if (bpmnElementType == "CALL_ACTIVITY" && state == "STARTED") {
      results[bpmnElementId] = MARKER_STYLE + "call-activity-" + state
    } else {
      results[bpmnElementId] = MARKER_STYLE + state
    }

    return results
  }, {})
}

function onElementClick(event) {
  const { element } = event

  let operation = operations.getSelected()
  if (!operation.is2xx) {
    // if current operation has not been successfully executed yet, take previous one
    operation = operations.get(operations.getSelectedIndex() - 1)
  }

  if (!operation || !operation.elementInstances) {
    return
  }

  const elementInstances = _filterByProcessInstance(operation.elementInstances)

  const elementInstance = elementInstances.findLast(e => e.bpmnElementId == element.id)
  if (!elementInstance) {
    return
  }

  const { job, task, userTask } = elementInstance
  if ((job || task || userTask) && operations.isLatest()) {
    if (job) {
      onJobClicked(job)
    } else if (task) {
      onTaskClicked(task)
    } else {
      onUserTaskClicked(userTask)
    }
    return
  } 

  if (element.type == "bpmn:CallActivity") {
    const child = queryElementInstanceByParent(elementInstance)
    if (!child) {
      return
    }

    bpmnXml.value = getBpmnXml(child.processId)
    processInstance.add(child.partition, child.processInstanceId, child.processId)
  }
}

function onJobClicked(job) {
  // ensure latest operation is selected
  const index = operations.size() - 1
  operations.setSelected(index)

  const { state, id } = job

  if (state == "DUE") {
    const operation =  newOperation("LockJobs")
    operation.data.id = id
    operations.patch(index, operation)
  } else if (state == "LOCKED") {
    const operation =  newOperation("CompleteJob")
    operation.data.id = id
    operations.patch(index, operation)
  } else if (state == "CAUSED_INCIDENT") {
    // query related incident
    const incident = queryIncidentByJob(job)

    const operation =  newOperation("ResolveIncident")
    operation.data.id = incident.id
    operations.patch(index, operation)
  } else if (state == "CREATED") {
    const operation =  newOperation("SetTime")
    operation.data.time = job.dueAt
    operations.patch(index, operation)
  }
}

function onTaskClicked(task) {
  // ensure latest operation is selected
  const index = operations.size() - 1
  operations.setSelected(index)

  const { state, id } = task

  if (state == "DUE") {
    const operation =  newOperation("ExecuteTasks")
    operation.data.id = id
    operations.patch(index, operation)
  } else if (state == "CAUSED_INCIDENT") {
    // query related incident
    const incident = queryIncidentByTask(task)

    const operation =  newOperation("ResolveIncident")
    operation.data.id = incident.id
    operations.patch(index, operation)
  } else if (state == "CREATED") {
    const operation =  newOperation("SetTime")
    operation.data.time = task.dueAt
    operations.patch(index, operation)
  }
}

function onUserTaskClicked(task) {
  // ensure latest operation is selected
  const index = operations.size() - 1
  operations.setSelected(index)

  const { id, revision } = task

  const operation =  newOperation("UpdateUserTask")
  operation.data.id = id
  operation.data.revision = revision
  operations.patch(index, operation)
}

/**
 * Updates markers and overlay, using element instances, jobs and tasks of the selected operation.
 * 
 * @param {Object} canvas Canvas of the BPMN JS viewer.
 * @param {Object} overlays Overlays of the BPMN JS viewer.
 */
function update(canvas, overlays, markers) {
  let operation = operations.getSelected()
  if (!operation.is2xx) {
    // if current operation has not been successfully executed yet, take previous one
    operation = operations.get(operations.getSelectedIndex() - 1)
  }

  overlays.hide()
  overlays.clear()

  for (const [bpmnElementId, style] of Object.entries(markers)) {
    canvas.removeMarker(bpmnElementId, style);
  }

  if (!operation) {
    return {}
  }

  const elementInstances = _filterByProcessInstance(operation.elementInstances)
  const newMarkers = collectMarkers(elementInstances)
  for (const [bpmnElementId, style] of Object.entries(newMarkers)) {
    canvas.addMarker(bpmnElementId, style);
  }

  if (_isProcessInstanceEnded(operation.elementInstances)) {
    return newMarkers
  }

  overlays.show()

  return newMarkers
}

/**
 * Determines if the process instance is ended.
 * 
 * @param {Array} elementInstances The operation's element instances.
 * @returns true, if the root element instance is ended. Otherwise false.
 */
function _isProcessInstanceEnded(elementInstances) {
  return elementInstances && elementInstances.length != 0 && elementInstances[0].endedAt
}

/**
 * Filters the given entities by the currently set process instance.
 * 
 * @param {Array} entities An array of element instances, jobs or tasks.
 * @returns A filteted array of entities, related to the set process instance.
 */
function _filterByProcessInstance(entities) {
  if (!entities) {
    return
  }

  return entities.filter(entity => {
    const { partition, processInstanceId } = entity
    return processInstance.getPartition() == partition && processInstance.getId() == processInstanceId
  })
}

export {
  onElementClick,
  update,

  // for testing
  collectMarkers,
}
