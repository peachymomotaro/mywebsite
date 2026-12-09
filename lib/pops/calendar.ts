import { getPopsDb } from "@/lib/pops/db";
import { addDays, dbDay, dayString, ownerDay } from "@/lib/pops/task-dates";

const columns = { id: true, title: true, turn: true, startDate: true, dueDate: true, nextAction: true, question: true } as const;
const outstanding = { turn: { not: null }, deletedAt: null } as const;

export async function calendarTasks(first: string, last: string) {
  const range = { gte: dbDay(first), lte: dbDay(last) };
  const tasks = await getPopsDb().popsTask.findMany({
    where: { ...outstanding, OR: [{ startDate: range }, { dueDate: range }] },
    select: columns, orderBy: [{ title: "asc" }, { id: "asc" }],
  });
  return tasks.map((task) => ({ ...task, startDate: dayString(task.startDate), dueDate: dayString(task.dueDate) }));
}

export async function upcomingTasks(days = 7, now = new Date()) {
  const today = ownerDay(now), through = addDays(today, days);
  const tasks = await getPopsDb().popsTask.findMany({
    where: { ...outstanding, OR: [{ startDate: { lte: dbDay(through) } }, { dueDate: { lte: dbDay(through) } }] },
    select: columns, orderBy: [{ dueDate: "asc" }, { startDate: "asc" }, { id: "asc" }],
  });
  return { today, through, tasks: tasks.map((task) => {
    const startDate = dayString(task.startDate), dueDate = dayString(task.dueDate);
    return { ...task, startDate, dueDate, overdue: !!dueDate && dueDate < today,
      actionable: !startDate || startDate <= today, url: "https://petercurry.org/pops/tasks/" + task.id };
  }) };
}
