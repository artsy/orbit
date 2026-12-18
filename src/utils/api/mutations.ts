/**
 * Plain `fetch` wrappers for the write endpoints described in
 * `docs/api-contract.md`. Each function throws an `Error` (message taken
 * from the API's `{ error }` envelope when present) on a non-ok response,
 * and otherwise returns the parsed JSON body.
 */
import {
  CreateEngineerBody,
  CreateOverrideBody,
  CreateRotationBody,
  CreateSwapBody,
  CreateTeamBody,
  DeleteEngineerConflict,
  Engineer,
  Override,
  Rotation,
  RotationMember,
  SetMembersBody,
  SetTeamMembersBody,
  Team,
  TeamMember,
  UpdateEngineerBody,
  UpdateOverrideBody,
  UpdateRotationBody,
  UpdateTeamBody,
} from "rotations/types"

async function failure(res: Response): Promise<Error> {
  let message = `Request failed with status ${res.status}`

  try {
    const body = await res.json()
    if (body?.error) {
      message = body.error
    }
  } catch {
    // response body wasn't JSON — fall back to the status message above
  }

  return new Error(message)
}

async function request<T>(
  input: string,
  init: RequestInit & { method: string }
): Promise<T> {
  const res = await fetch(input, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init.headers,
    },
  })

  if (!res.ok) throw await failure(res)

  return res.json()
}

export async function createEngineer(
  body: CreateEngineerBody
): Promise<Engineer> {
  return request<Engineer>("/api/engineers", {
    method: "POST",
    body: JSON.stringify(body),
  })
}

export async function updateEngineer(
  id: string,
  body: UpdateEngineerBody
): Promise<Engineer> {
  return request<Engineer>(`/api/engineers/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  })
}

export type DeleteEngineerResult =
  | { kind: "deleted"; engineer: Engineer }
  | { kind: "in-history"; conflict: DeleteEngineerConflict }

/**
 * Without `force`, an engineer who appears in a rotation's schedule history
 * isn't deleted: the API answers 409 and this returns the conflict instead.
 */
export async function deleteEngineer(
  id: string,
  force = false
): Promise<DeleteEngineerResult> {
  const res = await fetch(`/api/engineers/${id}${force ? "?force=true" : ""}`, {
    method: "DELETE",
  })

  if (res.status === 409) {
    const conflict: DeleteEngineerConflict = await res.json()
    return { kind: "in-history", conflict }
  }
  if (!res.ok) throw await failure(res)

  return { kind: "deleted", engineer: await res.json() }
}

export async function createRotation(
  body: CreateRotationBody
): Promise<Rotation> {
  return request<Rotation>("/api/rotations", {
    method: "POST",
    body: JSON.stringify(body),
  })
}

export async function updateRotation(
  id: string,
  body: UpdateRotationBody
): Promise<Rotation> {
  return request<Rotation>(`/api/rotations/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  })
}

export async function setMembers(
  rotationId: string,
  body: SetMembersBody
): Promise<RotationMember[]> {
  return request<RotationMember[]>(`/api/rotations/${rotationId}/members`, {
    method: "PUT",
    body: JSON.stringify(body),
  })
}

export async function createOverride(
  rotationId: string,
  body: CreateOverrideBody
): Promise<Override> {
  return request<Override>(`/api/rotations/${rotationId}/overrides`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

export async function updateOverride(
  id: string,
  body: UpdateOverrideBody
): Promise<Override> {
  return request<Override>(`/api/overrides/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  })
}

export async function deleteOverride(id: string): Promise<Override> {
  return request<Override>(`/api/overrides/${id}`, {
    method: "DELETE",
  })
}

export async function createSwap(
  rotationId: string,
  body: CreateSwapBody
): Promise<Override[]> {
  return request<Override[]>(`/api/rotations/${rotationId}/swaps`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

export async function createTeam(body: CreateTeamBody): Promise<Team> {
  return request<Team>("/api/teams", {
    method: "POST",
    body: JSON.stringify(body),
  })
}

export async function updateTeam(
  id: string,
  body: UpdateTeamBody
): Promise<Team> {
  return request<Team>(`/api/teams/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  })
}

export async function deleteTeam(id: string): Promise<Team> {
  return request<Team>(`/api/teams/${id}`, {
    method: "DELETE",
  })
}

export async function setTeamMembers(
  teamId: string,
  body: SetTeamMembersBody
): Promise<TeamMember[]> {
  return request<TeamMember[]>(`/api/teams/${teamId}/members`, {
    method: "PUT",
    body: JSON.stringify(body),
  })
}
