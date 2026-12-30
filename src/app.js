import { operations, processInstance } from "./state.js"

function buildUri(definition, data) {
  let uri = definition.requestUri
  
  let query = []
  for (const property of definition.properties) {
    if (property.inPath) {
      uri = uri.replace("{" + property.name + "}", data[property.name] || "-")
      
      delete data[property.name]
    } else if (property.inQuery && data[property.name]) {
      if (property.type == "array") {
        for (const value of data[property.name]) {
          query.push(property.name)
          query.push(value)
        }
      } else {
        query.push(property.name)
        query.push(data[property.name])
      }
      
      delete data[property.name]
    }
  }

  if (query.length == 0) {
    return uri
  }

  uri += "?"
  for (let i = 0; i < query.length; i += 2) {
    if (i != 0) {
      uri += "&"
    }

    uri += `${query[i]}=${query[i + 1]}`
  }

  return uri
}

function executeRequest(request, onSuccess, onError) {
  const selectedIndex = operations.getSelectedIndex()

  request.body = JSON.stringify(request.body, null, 2)

  const requestJson = JSON.stringify(request)

  const responseJson = window.playExecute(requestJson)
  if (!responseJson) {
    console.error(window.playError)

    if (onError) {
      onError()
    }

    return
  }

  const response = JSON.parse(responseJson)
  if (response.body.length != 0) {
    response.body = JSON.parse(response.body)
  }

  const is2xx = response.status >= 200 && response.status < 300
  const is4xx = response.status >= 400 && response.status < 500

  operations.patch(selectedIndex, {
    request,
    response,
    is2xx,
    is4xx,
  })

  if (onSuccess) {
    onSuccess(response, is2xx)
  }

  if (!is2xx) {
    return
  }

  if (!processInstance.getId()) {
    _processResponse(response, request, selectedIndex)
  }
  if (!processInstance.getId()) {
    return
  }

  operations.addEmpty()

  const { partition, id } = processInstance

  const criteria = {
    partition: partition,
    processInstanceId: id
  }

  const elementInstances = _queryElementInstances(criteria)
  
  const jobs = _queryJobs(criteria)
  const latestJobs = jobs.reduce((results, job) => {
    results[job.elementInstanceId] = job
    return results
  }, {})

  for (const [elementInstanceId, job] of Object.entries(latestJobs)) {
    if (_isRelevantWorkState(job.state)) {
      const elementInstance = _findElementInstance(elementInstances, elementInstanceId)
      elementInstance.job = job
    }
  }

  const tasks = _queryTasks(criteria)
  const latestTasks = tasks.reduce((results, task) => {
    results[task.elementInstanceId] = task
    return results
  }, {})

  for (const [elementInstanceId, task] of Object.entries(latestTasks)) {
    if (_isRelevantWorkState(task.state)) {
      const elementInstance = _findElementInstance(elementInstances, elementInstanceId)
      elementInstance.task = task
    }
  }

  const userTasks = _queryUserTasks(criteria)
  const latestUserTasks = userTasks.reduce((results, userTask) => {
    results[userTask.elementInstanceId] = userTask
    return results
  }, {})

  for (const [elementInstanceId, userTask] of Object.entries(latestUserTasks)) {
    if (_isRelevantUserTaskState(userTask.state)) {
      const elementInstance = _findElementInstance(elementInstances, elementInstanceId)
      elementInstance.userTask = userTask
    }
  }

  operations.patch(selectedIndex, {
    elementInstances: elementInstances,
    jobs: jobs,
    tasks: tasks
  })
}

function newOperation(component) {
  return {
    component: component,
    data: _newData(component)
  }
}

export {
  buildUri,
  executeRequest,
  newOperation,
}

function _processResponse(response, request, selectedIndex) {
  const { body } = response

  const tasks = _queryTasks({ type: "TRIGGER_EVENT" })
  if (request.operationId === "createProcess") {
    const elements = _queryElements({ processId: body.id })

    const noneStartEvent = elements.find(element => {
      return element.parentBpmnElementId === body.bpmnProcessId && element.bpmnElementType == "NONE_START_EVENT"
    })
    const messageStartEvents = elements.filter(element => {
      return element.parentBpmnElementId === body.bpmnProcessId && element.bpmnElementType == "MESSAGE_START_EVENT"
    })
    const signalStartEvents = elements.filter(element => {
      return element.parentBpmnElementId === body.bpmnProcessId && element.bpmnElementType == "SIGNAL_START_EVENT"
    })
    const timerStartEvents = elements.filter(element => {
      return element.parentBpmnElementId === body.bpmnProcessId && element.bpmnElementType == "TIMER_START_EVENT"
    })

    let startEventTypeCount = 0
    startEventTypeCount += noneStartEvent ? 1 : 0
    startEventTypeCount += messageStartEvents.length != 0 ? 1 : 0
    startEventTypeCount += signalStartEvents.length != 0 ? 1 : 0
    startEventTypeCount += timerStartEvents.length != 0 ? 1 : 0

    if (startEventTypeCount > 1) {
      operations.addEmpty()
    } else if (messageStartEvents.length != 0) {
      const operation = newOperation("SendMessage")
      operation.data.correlationKey = "any key"
      operation.data.name = messageStartEvents[0].eventDefinition.messageName
      operations.add(operation)
    } else if (signalStartEvents.length != 0) {
      const operation = newOperation("SendSignal")
      operation.data.name = signalStartEvents[0].eventDefinition.signalName
      operations.add(operation)
    } else if (timerStartEvents.length != 0) {
      const operation = newOperation("SetTime")
      operation.data.time = tasks[0].dueAt
      operations.add(operation)
    } else if (noneStartEvent || startEventTypeCount == 0) {
      operations.add({
        component: "CreateProcessInstance",
        data: {
          bpmnProcessId: body.bpmnProcessId,
          version: body.version,
          workerId: body.createdBy
        },
      })
    }
  } else if (request.operationId == "createProcessInstance") {
    processInstance.set(body.partition, body.id, body.processId)
  } else if (request.operationId == "executeTasks") {
    if (body.completed > 0) {
      processInstance.set(body.completedTasks[0].partition, body.completedTasks[0].processInstanceId, body.completedTasks[0].processId)
    } else {
      operations.add({
        component: "ExecuteTasks",
        data: {
          partition: tasks[0].partition,
          limit: 1
        }
      })
    }
  } else if (request.operationId == "sendMessage") {
    const dueTask = tasks.find(task => task.state === "DUE")

    if (dueTask) {
      operations.add({
        component: "ExecuteTasks",
        data: {
          partition: tasks[0].partition,
          limit: 1
        }
      })
    } else {
      operations.add(newOperation("SendMessage"))
    }
  } else if (request.operationId == "sendSignal") {
    const dueTask = tasks.find(task => task.state === "DUE")

    if (dueTask) {
      operations.add({
        component: "ExecuteTasks",
        data: {
          partition: tasks[0].partition,
          limit: 1
        }
      })
    } else {
      operations.add(newOperation("SendSignal"))
    }
  } else if (request.operationId == "setTime") {
    const dueTask = tasks.find(task => task.state === "DUE")

    if (dueTask) {
      operations.add({
        component: "ExecuteTasks",
        data: {
          partition: tasks[0].partition,
          limit: 1
        }
      })
    } else {
      operations.add(newOperation("SetTime"))
    }
  } else {
    operations.addEmpty()
  }

  if (tasks.length != 0) {
    operations.patch(selectedIndex, { tasks })
  }
}

function _query(entity, criteria) {
  const responseJson = window.playExecute(JSON.stringify({
    method: "POST",
    uri: `/${entity}/query`,
    body: JSON.stringify(criteria),
  }))
  if (responseJson === null) {
    console.error(window.playError)
    return
  }

  const response = JSON.parse(responseJson)
  if (response.status != 200) {
    console.error(response)
    return
  }

  const responseBody = JSON.parse(response.body)
  return responseBody.results
}

const _queryElements = _query.bind(this, "elements")
const _queryElementInstances = _query.bind(this, "element-instances")
const _queryJobs = _query.bind(this, "jobs")
const _queryTasks = _query.bind(this, "tasks")
const _queryUserTasks = _query.bind(this, "user-tasks")

function _newData(component) {
  const partition = processInstance.getPartition()
  const id = processInstance.getId()

  if (component == "CompleteJob") {
    return {
      partition: partition,
      completion: {
        calledProcess: {
          tags: [],
          variables: []
        },
        inclusiveGatewayDecision: [],
        timer: {}
      },
      workerId: "play"
    }
  } else if (component == "CreateProcess") {
    return {
      version: "1",
      workerId: "play"
    }
  } else if (component == "ExecuteTasks") {
    return {
      partition: partition,
      limit: 1,
      processInstanceId: id
    }
  } else if (component == "GetElementVariables") {
    return {
      partition: partition
    }
  } else if (component == "GetProcessVariables") {
    return {
      partition: partition,
      id: id
    }
  } else if (component == "LockJobs") {
    return {
      partition: partition,
      processIds: [ processInstance.getProcessId() ],
      limit: 1,
      workerId: "play"
    }
  } else if (component == "ResolveIncident") {
    return {
      partition: partition,
      workerId: "play"
    }
  } else if (component == "ResumeProcessInstance") {
    return {
      partition: partition,
      id: id,
      workerId: "play"
    }
  } else if (component == "SendMessage") {
    return {
      workerId: "play"
    }
  } else if (component == "SendSignal") {
    return {
      workerId: "play"
    }
  } else if (component == "SetElementVariables") {
    return {
      partition: partition,
      workerId: "play"
    }
  } else if (component == "SetProcessVariables") {
    return {
      partition: partition,
      id: id,
      workerId: "play"
    }
  } else if (component == "SetTime") {
    return {
      time: new Date().toISOString()
    }
  } else if (component == "SuspendProcessInstance") {
    return {
      partition: partition,
      id: id,
      workerId: "play"
    }
  } else if (component == "UnlockJobs") {
    return {
      partition: partition,
      workerId: "play"
    }
  } else if (component == "UnlockTasks") {
    return {
      partition: partition,
      engineId: "default-engine"
    }
  } else if (component == "UpdateUserTask") {
    return {
      partition: partition,
      workerId: "play"
    }
  } else {
    return {}
  }
}

function _findElementInstance(elementInstances, id) {
  let start = 0, end = elementInstances.length - 1

  while (start <= end) {
    let i = Math.floor((start + end) / 2)
    if (elementInstances[i].id == id) {
      return elementInstances[i]
    } else if (elementInstances[i].id < id) {
      start = i + 1
    } else {
      end = i - 1
    }
  }
}

function _isRelevantUserTaskState(state) {
  return state == "STARTED"
}

function _isRelevantWorkState(state) {
  return state == "CREATED" || state == "DUE" || state == "LOCKED" || state == "CAUSED_INCIDENT"
}
