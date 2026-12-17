import { Box } from "@artsy/palette"
import type { EventContentArg, EventInput } from "@fullcalendar/core"
import FullCalendar from "@fullcalendar/react"
import { useRouter } from "next/router"
import { FC, useMemo } from "react"
import { engineerColor } from "rotations/colors"
import { MyShift } from "rotations/types"
import {
  CalendarStyles,
  calendarOptions,
  eventBarStyle,
  zonedDate,
} from "./calendarShared"

const renderEvent = (arg: EventContentArg) => (
  <div
    className="orbit-event-clickable"
    style={{
      ...eventBarStyle,
      background: arg.event.extendedProps.color,
      color: "#FFFFFF",
      cursor: "pointer",
    }}
  >
    {arg.event.title}
  </div>
)

interface MyScheduleCalendarProps {
  shifts: MyShift[]
  /** Called with the visible window (ISO strings) on mount and on every navigation. */
  onRangeChange: (start: string, end: string) => void
}

export const MyScheduleCalendar: FC<MyScheduleCalendarProps> = ({
  shifts,
  onRangeChange,
}) => {
  const router = useRouter()

  const events = useMemo<EventInput[]>(
    () =>
      shifts.map((shift) => ({
        title: shift.rotationName,
        // A shift lands on the day it starts in its own rotation's timezone.
        start: zonedDate(shift.periodStart, shift.timezone),
        end: zonedDate(shift.periodEnd, shift.timezone), // exclusive for all-day
        allDay: true,
        backgroundColor: "transparent",
        borderColor: "transparent",
        extendedProps: {
          rotationId: shift.rotationId,
          color: engineerColor(shift.rotationId),
        },
      })),
    [shifts]
  )

  return (
    <Box>
      <CalendarStyles />
      <FullCalendar
        {...calendarOptions}
        events={events}
        eventContent={renderEvent}
        eventClick={(arg) =>
          router.push(`/rotations/${arg.event.extendedProps.rotationId}`)
        }
        datesSet={(arg) => onRangeChange(arg.startStr, arg.endStr)}
      />
    </Box>
  )
}
