export type Project = {
  id: string;
  name: string;
  description: string;
  color: string;
  repositoryUrl: string | null;
  techStack: string[];
  _count: { tasks: number };
};
