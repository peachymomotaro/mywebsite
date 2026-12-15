import Link from "next/link";
import { calendarTasks } from "@/lib/pops/calendar";
import { addDays, dateSchema, monthBounds, ownerDay } from "@/lib/pops/task-dates";

export const metadata = { title: "Calendar" };
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const today = ownerDay();
  const { month: requested } = await searchParams;
  const month = typeof requested === "string" && /^\d{4}-\d{2}$/.test(requested) && dateSchema.safeParse(requested + "-01").success
    ? requested : today.slice(0, 7);
  const { first, last, previous, next, label, offset } = monthBounds(month);
  const tasks = await calendarTasks(first, last);
  const days = Array.from({ length: Number(last.slice(-2)) }, (_, index) => addDays(first, index));
  const entries = (day: string) => tasks.filter((task) => task.startDate === day || task.dueDate === day);
  const taskLinks = (day: string) => entries(day).map((task) => <li key={task.id}>
    <Link href={"/pops/tasks/" + task.id}>{task.title}</Link>
    <span className="pops-meta"> {task.dueDate === day ? "Due" : "Starts"}</span>
  </li>);
  const slots = [...Array.from({ length: offset }, () => null), ...days];
  while (slots.length % 7) slots.push(null);
  return <>
    <h1>Calendar</h1>
    <div className="pops-calendar-nav">
      <Link href={"/pops/calendar?month=" + previous}>Previous</Link>
      <h2>{label}</h2>
      <Link href={"/pops/calendar?month=" + next}>Next</Link>
      {month !== today.slice(0, 7) && <Link href="/pops/calendar">This month</Link>}
    </div>
    <table className="pops-calendar-grid" aria-label={label}>
      <thead><tr>{weekdays.map((day) => <th key={day} scope="col">{day}</th>)}</tr></thead>
      <tbody>{Array.from({ length: slots.length / 7 }, (_, row) => <tr key={row}>
        {slots.slice(row * 7, row * 7 + 7).map((day, index) => <td key={index}>
          {day && <><time dateTime={day} aria-current={day === today ? "date" : undefined}>{Number(day.slice(-2))}</time>
            <ul>{taskLinks(day)}</ul></>}
        </td>)}
      </tr>)}</tbody>
    </table>
    <div className="pops-calendar-agenda">
      {days.filter((day) => entries(day).length).map((day) => <section key={day}>
        <h3><time dateTime={day}>{new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(day + "T00:00:00Z"))}</time></h3>
        <ul>{taskLinks(day)}</ul>
      </section>)}
    </div>
    {!tasks.length && <p className="pops-muted">No dated tasks this month.</p>}
    <p className="pops-meta">Set or change dates when editing a task.</p>
  </>;
}
