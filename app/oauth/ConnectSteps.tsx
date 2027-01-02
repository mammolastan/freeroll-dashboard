/** How to add an address in Claude and ChatGPT. No colors, so it fits light and dark pages. */
export function ConnectSteps() {
  const steps = [
    [
      'In Claude',
      [
        'Open the Connectors page and choose "Add custom connector".',
        'Paste the address, add it and choose Connect.',
        'Sign in to your league here and choose Allow.',
      ],
    ],
    [
      'In ChatGPT',
      [
        'On the ChatGPT website, open Plugins from the menu.',
        'Choose Add, then "Add custom MCP server".',
        'Type a name, such as your league\'s name, and paste the address under Server URL. Leave Authentication on OAuth.',
        'Tick "I understand and want to continue" and choose "Create as a plugin".',
        'Sign in to your league here when asked and choose Allow.',
      ],
    ],
  ] as const;
  return (
    <>
      {steps.map(([title, list]) => (
        <div key={title} className="text-sm">
          <h3 className="font-medium">{title}</h3>
          <ol className="list-decimal pl-5 mt-1">
            {list.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      ))}
      <p className="text-sm">
        Menu names in Claude and ChatGPT change now and then, and some plans don&apos;t include this.
      </p>
    </>
  );
}
