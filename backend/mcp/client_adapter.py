"""Call TalentAlign tools through the FastMCP client and its in-process transport."""

import asyncio

from fastmcp import Client

from backend.mcp.server import mcp


class MCPClientAdapter:
    def __init__(self, mcp_server=mcp):
        self.server = mcp_server

    async def list_tools(self):
        async with Client(self.server) as client:
            return [{"name": tool.name, "description": tool.description} for tool in await client.list_tools()]

    async def call_tool(self, tool_name, arguments=None):
        async with Client(self.server) as client:
            result = await client.call_tool(tool_name, arguments or {})
            if result.structured_content is not None:
                return result.structured_content.get("result", result.structured_content)
            return result.data

    def call_sync(self, tool_name, **arguments):
        return asyncio.run(self.call_tool(tool_name, arguments))


mcp_client = MCPClientAdapter()
