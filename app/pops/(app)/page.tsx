import Link from "next/link";
import { TaskList } from "@/components/pops/WorkViews";
import { listWork } from "@/lib/pops/lifecycle";
import { listProjects } from "@/lib/pops/projects-ideas";

export const metadata = { title: "Your turn" };

export default async function YourTurnPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  const { cursor } = await searchParams;
  const [{ tasks, nextCursor }, projects] = await Promise.all([listWork({ turn: "human", cursor }), listProjects()]);
  return <>
    <h1>Your turn</h1>
    {tasks.length ? <TaskList tasks={tasks} projects={projects} /> : <p className="pops-lede">No questions waiting for you.</p>}
    {nextCursor && <Link href={`/pops?cursor=${nextCursor}`}>More questions</Link>}
  </>;
}
