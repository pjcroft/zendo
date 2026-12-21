import { useCallback } from "react";
import { useSetAtom } from "jotai";
import { useNavigate } from "react-router";
import type {
  ChangedMessage,
  EnvironmentChangedMessage,
  ProjectChangedMessage,
  ThreadChangedMessage,
} from "@cloudroom/domain";
import {
  destroyPersistedBrowserViewsForEnvironment,
  destroyPersistedBrowserViewsForThread,
} from "@/components/right-panel/tabs/browser-visibility";
import { collapsedProjectIdsAtom } from "@/components/sidebar/sidebarCollapsedAtoms";
import { appToast } from "@/components/ui/app-toast";
import { wasOwnThreadDelete } from "@/lib/own-thread-deletes";
import { getRootComposeRoutePath } from "@/lib/route-paths";
import { closePanesForThreadsAtom } from "@/lib/split-layout/atoms";
import { getDesktopBrowserApi } from "@/lib/room-desktop";
import { useRouteState } from "../useRouteState";

type DeletedResourceRouteChangeHandler = (message: ChangedMessage) => void;

function isDeletedProjectMessage(
  message: ChangedMessage,
): message is ProjectChangedMessage & { id: string } {
  return (
    message.entity === "project" &&
    message.id !== undefined &&
    message.changes.includes("project-deleted")
  );
}

function isDeletedThreadMessage(
  message: ChangedMessage,
): message is ThreadChangedMessage & { id: string } {
  return (
    message.entity === "thread" &&
    message.id !== undefined &&
    message.changes.includes("thread-deleted")
  );
}

function isDeletedEnvironmentMessage(
  message: ChangedMessage,
): message is EnvironmentChangedMessage & { id: string } {
  return (
    message.entity === "environment" &&
    message.id !== undefined &&
    message.changes.includes("environment-deleted")
  );
}

export function useDeletedResourceRouteOwner(): DeletedResourceRouteChangeHandler {
  const navigate = useNavigate();
  const setCollapsedProjectIdList = useSetAtom(collapsedProjectIdsAtom);
  const closePanesForThreads = useSetAtom(closePanesForThreadsAtom);
  const { projectId: routeProjectId, threadId: routeThreadId } =
    useRouteState();

  return useCallback(
    (message: ChangedMessage) => {
      if (isDeletedProjectMessage(message)) {
        const deletedProjectId = message.id;
        setCollapsedProjectIdList((current) =>
          current.filter((projectId) => projectId !== deletedProjectId),
        );
        if (routeProjectId === deletedProjectId) {
          navigate(getRootComposeRoutePath(), { replace: true });
        }
        return;
      }

      if (!isDeletedThreadMessage(message)) {
        if (isDeletedEnvironmentMessage(message)) {
          destroyPersistedBrowserViewsForEnvironment({
            desktopBrowser: getDesktopBrowserApi(),
            environmentId: message.id,
          });
        }
        return;
      }
      const deletedThreadId = message.id;
      destroyPersistedBrowserViewsForThread({
        desktopBrowser: getDesktopBrowserApi(),
        threadId: deletedThreadId,
      });
      // Real delete: a thread deleted on another Mac closes here — its panes go, the route leaves
      // if it was the open one, and a brief notice says why rather than leaving an error where the
      // conversation was. Paul's own click in this window gets no announcement.
      const closed = closePanesForThreads([deletedThreadId]);
      const wasOpen = routeThreadId === deletedThreadId || closed.removedAny;
      if (routeThreadId === deletedThreadId) {
        navigate(getRootComposeRoutePath());
      }
      if (wasOpen && !wasOwnThreadDelete(deletedThreadId)) {
        appToast.message("That thread was deleted on another Mac");
      }
    },
    [closePanesForThreads, navigate, routeProjectId, routeThreadId, setCollapsedProjectIdList],
  );
}
