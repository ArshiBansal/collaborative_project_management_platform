export type Project = {
  id: string;
  name: string;
  description: string;
  color: string;
  _count: { tasks: number };
};
