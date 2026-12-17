import { Box, Text } from "@artsy/palette"
import { MyScheduleCalendar } from "components/schedule/MyScheduleCalendar"
import Link from "next/link"
import { useState } from "react"
import { useMySchedule } from "utils/hooks/useApi"

export default function MySchedulePage() {
  // The calendar reports its visible window once it mounts, and we fetch the
  // shifts for exactly that range.
  const [range, setRange] = useState<{ start?: string; end?: string }>({})
  const { data, error, isLoading } = useMySchedule(range.start, range.end)

  const engineer = data?.engineer
  const noShiftsPossible = data && !engineer?.active

  return (
    <Box>
      <Text variant="xl">My Schedule</Text>

      {error && (
        <Text variant="sm" color="red100" mt={1}>
          Couldn&apos;t load your schedule. Please try again later.
        </Text>
      )}

      {noShiftsPossible ? (
        <Text variant="sm" color="mono60" mt={1}>
          {engineer
            ? "Your engineer record is deactivated, so you have no shifts. "
            : "No engineer record uses your sign-in email, so there are no shifts to show. "}
          <Link href="/engineers" style={{ color: "inherit" }}>
            Go to Engineers
          </Link>
        </Text>
      ) : (
        <Box mt={2}>
          {isLoading && (
            <Text variant="xs" color="mono60" mb={0.5}>
              Updating…
            </Text>
          )}
          <MyScheduleCalendar
            shifts={data?.shifts ?? []}
            onRangeChange={(start, end) => setRange({ start, end })}
          />
        </Box>
      )}
    </Box>
  )
}
