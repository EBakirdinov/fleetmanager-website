<?php

namespace App\Controller\Api;

use App\Service\AccountService;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Routing\Annotation\Route;

/**
 * @Route("/api/session")
 */
class SessionController extends AbstractController
{
    private $accountService;

    public function __construct(AccountService $accountService)
    {
        $this->accountService = $accountService;
    }

    /**
     * @Route("/login", name="api_session_login", methods={"POST"})
     */
    public function login(Request $request): JsonResponse
    {
        $data = $this->decodeJson($request);
        if (empty($data['email']) || empty($data['password'])) {
            return new JsonResponse(['error' => 'Email and password are required.'], 400);
        }

        $result = $this->accountService->login($data);
        if ($result['status'] < 200 || $result['status'] >= 300) {
            $message = $this->extractErrorMessage($result['body']) ?? 'Invalid credentials.';
            return new JsonResponse(['error' => $message], $result['status'] >= 400 ? $result['status'] : 401);
        }

        $user = $this->accountService->getUserData();
        return $this->withRememberCookie(new JsonResponse(['user' => $user]), $request);
    }

    /**
     * @Route("/register", name="api_session_register", methods={"POST"})
     */
    public function register(Request $request): JsonResponse
    {
        $data = $this->decodeJson($request);
        if (empty($data['email']) || empty($data['password']) || empty($data['companyName'])) {
            return new JsonResponse(['error' => 'Email, password and company name are required.'], 400);
        }

        $result = $this->accountService->register($data);
        if ($result['status'] < 200 || $result['status'] >= 300 || empty($result['body']['token'])) {
            $message = $this->extractErrorMessage($result['body']) ?? 'Registration failed.';
            return new JsonResponse(['error' => $message], $result['status'] >= 400 ? $result['status'] : 400);
        }

        $user = $this->accountService->getUserData();
        return $this->withRememberCookie(new JsonResponse(['user' => $user]), $request);
    }

    /**
     * A driver opening their invite link: without a password, whose it is;
     * with one, set it and sign them in.
     *
     * @Route("/driver-invite", name="api_session_driver_invite", methods={"POST"})
     */
    public function driverInvite(Request $request): JsonResponse
    {
        $data = $this->decodeJson($request);
        $result = $this->accountService->driverInvite($data);
        if ($result['status'] < 200 || $result['status'] >= 300) {
            $message = $this->extractErrorMessage($result['body']) ?? 'The service is not responding. Try again.';
            return new JsonResponse(['error' => $message], $result['status'] >= 400 ? $result['status'] : 503);
        }
        if (!isset($data['password'])) {
            return new JsonResponse($result['body']);
        }

        $this->accountService->login(['email' => $result['body']['email'], 'password' => $data['password']]);

        return $this->withRememberCookie(new JsonResponse(['user' => $this->accountService->getUserData()]), $request);
    }

    /**
     * @Route("/me", name="api_session_me", methods={"GET"})
     */
    public function me(Request $request): JsonResponse
    {
        if (!$this->accountService->isAuthenticated()) {
            return new JsonResponse(['error' => 'Not authenticated.'], 401);
        }

        $user = $this->accountService->getUserData();
        if (!$user) {
            // Only a refusal ends the session. An API that is down or slow
            // says nothing about who this is.
            if (!in_array($this->accountService->getLastUserStatus(), [401, 403, 404], true)) {
                return new JsonResponse(['error' => 'The service is not responding. Try again.'], 503);
            }

            $this->accountService->logout();
            return $this->forget(new JsonResponse(['error' => 'Session expired.'], 401));
        }

        return $this->withRememberCookie(new JsonResponse(['user' => $user]), $request);
    }

    /**
     * @Route("/logout", name="api_session_logout", methods={"POST"})
     */
    public function logout(): JsonResponse
    {
        $this->accountService->logout();
        return $this->forget(new JsonResponse(['ok' => true]));
    }

    /**
     * Keep a driver signed in, and renew that each time they open the portal.
     * Any other login drops the cookie, or an office user on the same browser
     * would turn back into the driver when their own session ends.
     */
    private function withRememberCookie(JsonResponse $response, Request $request): JsonResponse
    {
        if (!$this->accountService->isDriver()) {
            return $request->cookies->has(AccountService::REMEMBER_COOKIE) ? $this->forget($response) : $response;
        }

        $response->headers->setCookie($this->accountService->rememberCookie($request->isSecure()));

        return $response;
    }

    private function forget(JsonResponse $response): JsonResponse
    {
        $response->headers->clearCookie(AccountService::REMEMBER_COOKIE);

        return $response;
    }

    private function decodeJson(Request $request): array
    {
        $raw = (string) $request->getContent();
        $data = json_decode($raw, true);
        return is_array($data) ? $data : [];
    }

    private function extractErrorMessage($body): ?string
    {
        if (!is_array($body)) {
            return null;
        }
        return $body['message']
            ?? $body['error']
            ?? $body['detail']
            ?? ($body['errors'][0]['message'] ?? null);
    }
}
