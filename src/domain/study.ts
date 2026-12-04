import type { StudyAssignments, Workspace } from './types'

export function defaultAssignments(workspace: Workspace): StudyAssignments {
  return { groups: [], direct: [], sharedProjectIds: workspace.projects.map(({ id }) => id) }
}

export function assignedProjectIds(workspace: Workspace, login: string): Set<string> {
  const { study } = workspace
  if (!study) return new Set(workspace.projects.map(({ id }) => id))
  return new Set([
    ...study.sharedProjectIds,
    ...study.groups
      .filter((group) => group.members.includes(login))
      .flatMap((group) => group.projectIds),
    ...study.direct
      .filter((assignment) => assignment.login === login)
      .flatMap((assignment) => assignment.projectIds),
  ])
}

export function isProjectAllowed(workspace: Workspace, login: string, projectId: string | null) {
  return (
    projectId === null ||
    !workspace.study ||
    (workspace.projects.some((project) => project.id === projectId && !project.archived) &&
      assignedProjectIds(workspace, login).has(projectId))
  )
}
