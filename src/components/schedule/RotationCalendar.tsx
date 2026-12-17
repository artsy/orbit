import { Box, Text } from "@artsy/palette"
import type { EventContentArg, EventInput } from "@fullcalendar/core"
import FullCalendar from "@fullcalendar/react"
import { FC, useMemo, useState } from "react"
import { Engineer, ScheduleEntry } from "rotations/types"
import { engineerColor } from "rotations/colors"
import { useSchedule } from "utils/hooks/useApi"
import {
  CalendarStyles,
  calendarOptions,
  eventBarStyle,
  zonedDate,
} from "./calendarShared"

// Fully custom event rendering (see events builder): the covering engineer is a
// solid colored bar; an overridden period also gets a separate, muted
// struck-through bar for the originally scheduled engineer, stacked above it —
// so overrides read separately from who is really on call.
const renderEvent = (arg: EventContentArg) => {
  const { kind, color, label, clickable } = arg.event.extendedProps

  if (kind === "replaced") {
    return (
      <div
        style={{
          ...eventBarStyle,
          border: `1px dashed ${color}`,
          color,
          background: "transparent",
          textDecoration: "line-through",
          opacity: 0.85,
        }}
      >
        {arg.event.title}
      </div>
    )
  }

  return (
    <div
      className={clickable ? "orbit-event-clickable" : undefined}
      style={{
        ...eventBarStyle,
        background: color,
        color: "#FFFFFF",
        cursor: clickable ? "pointer" : undefined,
      }}
    >
      {arg.event.title}
      {label ? ` (${label})` : ""}
    </div>
  )
}

interface RotationCalendarProps {
  rotationId: string
  timezone: string
  engineersById: Record<string, Engineer>
  /** Tapping the on-call (main person) bar of a normal period requests a swap. */
  onSwapRequest?: (entry: ScheduleEntry) => void
  /** Tapping the on-call bar of an overridden/swapped period requests actions. */
  onOverrideAction?: (entry: ScheduleEntry) => void
}

export const RotationCalendar: FC<RotationCalendarProps> = ({
  rotationId,
  timezone,
  engineersById,
  onSwapRequest,
  onOverrideAction,
}) => {
  // FullCalendar reports the visible window via datesSet; we fetch the schedule
  // for exactly that range.
  const [range, setRange] = useState<{ start?: string; end?: string }>({})
  const { data: schedule, isLoading } = useSchedule(
    rotationId,
    range.start,
    range.end
  )

  const events = useMemo<EventInput[]>(() => {
    const result: EventInput[] = []

    ;(schedule?.entries ?? []).forEach((entry) => {
      const isSwap = !!entry.override?.swapGroupId
      const isOverride = !!entry.override
      const replaced =
        isOverride && entry.baseEngineerId !== entry.effectiveEngineerId
      const start = zonedDate(entry.periodStart, timezone)
      const end = zonedDate(entry.periodEnd, timezone) // exclusive for all-day

      const nameFor = (id: string | null) =>
        id ? engineersById[id]?.name ?? "Unknown" : "Unassigned"

      // The originally-scheduled engineer, shown separately (muted) above the
      // real on-call bar only when an override/swap changed the assignment.
      if (replaced) {
        result.push({
          title: nameFor(entry.baseEngineerId),
          start,
          end,
          allDay: true,
          backgroundColor: "transparent",
          borderColor: "transparent",
          extendedProps: {
            kind: "replaced",
            color: engineerColor(entry.baseEngineerId),
            sortKey: 0,
          },
        })
      }

      // Who is really on call.
      result.push({
        title: nameFor(entry.effectiveEngineerId),
        start,
        end,
        allDay: true,
        backgroundColor: "transparent",
        borderColor: "transparent",
        extendedProps: {
          kind: "effective",
          color: engineerColor(entry.effectiveEngineerId),
          label: isSwap ? "swap" : isOverride ? "override" : null,
          sortKey: 1,
          clickable: !!(onSwapRequest || onOverrideAction),
          entry,
        },
      })
    })

    return result
  }, [schedule, engineersById, timezone, onSwapRequest, onOverrideAction])

  return (
    <Box>
      <CalendarStyles />
      {isLoading && (
        <Text variant="xs" color="mono60" mb={0.5}>
          Updating…
        </Text>
      )}
      <FullCalendar
        {...calendarOptions}
        events={events}
        eventContent={renderEvent}
        eventOrder="start,sortKey"
        eventClick={(arg) => {
          const props = arg.event.extendedProps
          if (props.kind === "effective" && props.entry) {
            const entry = props.entry as ScheduleEntry
            if (entry.override) {
              onOverrideAction?.(entry)
            } else {
              onSwapRequest?.(entry)
            }
          }
        }}
        datesSet={(arg) => setRange({ start: arg.startStr, end: arg.endStr })}
      />
    </Box>
  )
}
