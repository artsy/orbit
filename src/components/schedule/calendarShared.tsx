import { TZDate } from "@date-fns/tz"
import type { CalendarOptions } from "@fullcalendar/core"
import dayGridPlugin from "@fullcalendar/daygrid"
import { format, parseISO } from "date-fns"
import { CSSProperties, FC } from "react"

// Calendar date (YYYY-MM-DD) of an instant, in the given timezone.
export const zonedDate = (iso: string, timezone: string) =>
  format(new TZDate(parseISO(iso).getTime(), timezone), "yyyy-MM-dd")

// Props every Orbit calendar shares: a month grid with a 2-week alternative.
export const calendarOptions = {
  plugins: [dayGridPlugin],
  initialView: "dayGridMonth",
  headerToolbar: {
    left: "prev,next today",
    center: "title",
    right: "dayGridTwoWeek,dayGridMonth",
  },
  views: {
    dayGridTwoWeek: {
      type: "dayGrid",
      duration: { weeks: 2 },
      buttonText: "2 weeks",
    },
    dayGridMonth: {
      buttonText: "Month",
    },
  },
  eventDisplay: "block",
  height: "auto",
  firstDay: 1,
} satisfies CalendarOptions

export const eventBarStyle: CSSProperties = {
  borderRadius: 4,
  padding: "0 4px",
  fontSize: 11,
  lineHeight: "16px",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
}

export const CalendarStyles: FC = () => (
  <style>{`
    .fc .fc-day-sat, .fc .fc-day-sun { background: rgba(0, 0, 0, 0.03); }
    .fc .fc-day-today { background: rgba(0, 0, 0, 0.06) !important; box-shadow: inset 0 0 0 2px rgba(0, 0, 0, 0.25); }
    .orbit-event-clickable { transition: filter 0.1s ease; }
    .orbit-event-clickable:hover { filter: brightness(0.9); }
  `}</style>
)
