export type User = { id: string; name: string; email: string };
export type Organization = {
  id: string;
  name: string;
  role: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";
};
export type Member = { id: string; role: Organization["role"]; user: User };
