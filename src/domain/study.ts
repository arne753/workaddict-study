import type { StudyAssignments, Workspace } from './types'

export type ProjectAccess = { mode: 'shared' } | { mode: 'groups'; groupIds: string[] }

export function defaultAssignments(workspace: Workspace): StudyAssignments {
  return { groups: [], direct: [], sharedProjectIds: workspace.projects.map(({ id }) => id) }
}

export function assignProjects(
  study: StudyAssignments,
  projectIds: string[],
  assignment: ProjectAccess,
): StudyAssignments {
  const selected = new Set(projectIds)
  const keepOthers = (ids: string[]) => ids.filter((id) => !selected.has(id))
  return {
    ...study,
    sharedProjectIds:
      assignment.mode === 'shared'
        ? [...keepOthers(study.sharedProjectIds), ...selected]
        : keepOthers(study.sharedProjectIds),
    groups: study.groups.map((group) => ({
      ...group,
      projectIds:
        assignment.mode === 'groups' && assignment.groupIds.includes(group.id)
          ? [...keepOthers(group.projectIds), ...selected]
          : keepOthers(group.projectIds),
    })),
    direct: study.direct.map((item) => ({ ...item, projectIds: keepOthers(item.projectIds) })),
  }
}

export function assignMembers(
  study: StudyAssignments,
  groupId: string,
  logins: string[],
): StudyAssignments {
  return {
    ...study,
    groups: study.groups.map((group) =>
      group.id === groupId
        ? { ...group, members: [...new Set([...group.members, ...logins])] }
        : group,
    ),
  }
}

export function setMemberGroups(
  study: StudyAssignments,
  login: string,
  groupIds: string[],
): StudyAssignments {
  return {
    ...study,
    groups: study.groups.map((group) => {
      const selected = groupIds.includes(group.id)
      if (selected === group.members.includes(login)) return group
      return {
        ...group,
        members: selected
          ? [...group.members, login]
          : group.members.filter((member) => member !== login),
      }
    }),
  }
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

export function availableProjects(workspace: Workspace, logins: readonly string[]) {
  const assignments = workspace.study ? logins.map((login) => assignedProjectIds(workspace, login)) : []
  return workspace.projects.filter((project) => !project.archived && assignments.every((ids) => ids.has(project.id)))
}

export function isProjectAllowed(workspace: Workspace, login: string, projectId: string | null) {
  return (
    projectId === null ||
    !workspace.study ||
    (workspace.projects.some((project) => project.id === projectId && !project.archived) &&
      assignedProjectIds(workspace, login).has(projectId))
  )
}
