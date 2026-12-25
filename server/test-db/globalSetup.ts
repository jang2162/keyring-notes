import { startPostgres } from "@sillplate/testing";
import { execFileSync } from "node:child_process";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  interface ProvidedContext {
    postgresUrl: string;
  }
}

/** 컨테이너 하나를 띄우고 시험마다 DB 를 따로 만든다 */
export default async function setup(project: TestProject) {
  if (!process.env.DOCKER_HOST) {
    // Colima 처럼 기본 소켓이 아닌 곳을 쓰는 컨텍스트는 testcontainers 가 찾지 못한다
    const host = execFileSync("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], { encoding: "utf8" }).trim();
    if (host && host !== "unix:///var/run/docker.sock") {
      process.env.DOCKER_HOST = host;
      process.env.TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE ??= "/var/run/docker.sock";
    }
  }
  const postgres = await startPostgres();
  project.provide("postgresUrl", postgres.url);
  return () => postgres.stop();
}
